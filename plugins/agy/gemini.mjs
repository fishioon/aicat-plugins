// The CLI speaks Gemini generateContent. Forward just the current model
// and the tools available through the Room's MCP grant.
function normalize(schema) {
  if (!schema || typeof schema !== "object") return;
  if (typeof schema.type === "string") schema.type = schema.type.toLowerCase();
  for (const child of Object.values(schema)) normalize(child);
}

export function chat(request, model) {
  const messages = [],
    tools = [];
  for (const group of request.tools ?? []) {
    for (const fn of group.functionDeclarations ?? []) {
      if (
        fn.name !== "call_mcp_tool" &&
        !/^mcp_aicat_|^mcp__aicat__/.test(fn.name)
      )
        continue;
      const parameters = fn.parametersJsonSchema ??
        fn.parameters ?? { type: "object" };
      normalize(parameters);
      tools.push({
        type: "function",
        function: { name: fn.name, description: fn.description, parameters },
      });
    }
  }
  for (const part of request.systemInstruction?.parts ?? []) {
    if (part.text) messages.push({ role: "system", content: part.text });
  }
  const pending = new Map();
  for (const [i, c] of (request.contents ?? []).entries()) {
    const role = c.role === "model" ? "assistant" : "user";
    const calls = [];
    let content = "";
    for (const [j, part] of (c.parts ?? []).entries()) {
      if (part.thought) continue;
      if (part.functionCall) {
        const { name, args, id } = part.functionCall;
        const key = id || "call_" + i + "_" + j;
        if (!pending.has(name)) pending.set(name, []);
        pending.get(name).push(key);
        calls.push({
          id: key,
          type: "function",
          function: { name, arguments: JSON.stringify(args ?? {}) },
        });
      } else if (part.functionResponse) {
        const { name, id, response } = part.functionResponse;
        const ids = pending.get(name) ?? [];
        const index = id ? ids.indexOf(id) : 0;
        const [key] = index >= 0 ? ids.splice(index, 1) : [];
        messages.push({
          role: "tool",
          tool_call_id: id || key,
          content: JSON.stringify(response),
        });
      } else if (part.inlineData) {
        const { mimeType, data } = part.inlineData;
        messages.push({
          role,
          content: [
            {
              type: "image_url",
              image_url: { url: "data:" + mimeType + ";base64," + data },
            },
          ],
        });
      } else content += part.text ?? "";
    }
    if (content || calls.length)
      messages.push({
        role,
        content,
        tool_calls: calls.length ? calls : undefined,
      });
  }
  return {
    model,
    messages,
    stream: false,
    tools: tools.length ? tools : undefined,
  };
}

function gemini(response, tools) {
  const message = response.choices[0].message;
  const parts = [];
  if (message.content) parts.push({ text: message.content });
  for (const call of message.tool_calls ?? []) {
    const { name, arguments: args } = call.function;
    if (!tools?.some((t) => t.function.name === name))
      throw Error("Invalid tool");
    parts.push({ functionCall: { id: call.id, name, args: JSON.parse(args) } });
  }
  if (!parts.length) parts.push({ text: "" });
  const { prompt_tokens: input = 0, completion_tokens: output = 0 } =
    response.usage ?? {};
  return {
    candidates: [
      { index: 0, content: { role: "model", parts }, finishReason: "STOP" },
    ],
    usageMetadata: {
      promptTokenCount: input,
      candidatesTokenCount: output,
      totalTokenCount: input + output,
    },
  };
}

export function bridge(base, model) {
  const root = crypto.randomUUID();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: 64 << 20,
    async fetch(req, server) {
      if (
        req.method !== "POST" ||
        req.headers.has("origin") ||
        req.headers.get("host") !== server.url.host ||
        new URL(req.url).pathname !==
          "/" + root + "/v1beta/models/room:streamGenerateContent"
      )
        return new Response("Invalid request", { status: 400 });
      server.timeout(req, 0);
      try {
        const body = chat(await req.json(), model);
        const result = await fetch(base + "/chat/completions", {
          method: "POST",
          redirect: "error",
          headers: {
            "content-type": "application/json",
            "X-Aicat-Agent": "Antigravity CLI",
          },
          signal: AbortSignal.any([req.signal, AbortSignal.timeout(600000)]),
          body: JSON.stringify(body),
        });
        if (!result.ok) throw Error();
        const data = gemini(await result.json(), body.tools);
        return new Response("data: " + JSON.stringify(data) + "\n\n", {
          headers: { "content-type": "text/event-stream" },
        });
      } catch {
        return new Response("Invalid gateway response", { status: 502 });
      }
    },
  });
  return { url: server.url.href + root, close: () => server.stop(true) };
}
