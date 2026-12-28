import { test, expect } from "bun:test";
import { bridge, chat } from "./gemini.mjs";

test("only Room tools are offered and duplicate calls keep separate responses", () => {
  const name = "call_mcp_tool";
  const request = chat(
    {
      systemInstruction: { parts: [{ text: "rules" }] },
      contents: [
        {
          role: "user",
          parts: [{ inlineData: { mimeType: "image/png", data: "AA==" } }],
        },
        {
          role: "model",
          parts: [
            { thought: true, text: "ignore" },
            { functionCall: { name, args: {} } },
            { functionCall: { name, id: "second" } },
          ],
        },
        {
          role: "user",
          parts: [
            {
              functionResponse: { name, id: "second", response: { ok: true } },
            },
            { functionResponse: { name, response: { ok: true } } },
          ],
        },
      ],
      tools: [
        {
          functionDeclarations: [
            { name: "run_command" },
            { name: "mcp_other_tool" },
            {
              name,
              parameters: {
                type: "OBJECT",
                properties: { x: { type: "STRING" } },
              },
            },
          ],
        },
      ],
    },
    "local/model",
  );
  expect(request.model).toBe("local/model");
  expect(request.tools.map((t) => t.function.name)).toEqual([name]);
  expect(request.tools[0].function.parameters.properties.x.type).toBe("string");
  const [system, image, calls, second, first] = request.messages;
  expect(system).toEqual({ role: "system", content: "rules" });
  expect(image.content[0].image_url.url).toBe("data:image/png;base64,AA==");
  expect(calls.content).toBe("");
  expect(second.tool_call_id).toBe("second");
  expect(first.tool_call_id).toBe(calls.tool_calls[0].id);
});

test("the bridge blocks browser requests and undeclared tools", async () => {
  let count = 0;
  const gateway = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      count++;
      return Response.json({
        choices: [
          {
            message: {
              tool_calls: [
                { function: { name: "run_command", arguments: "{}" } },
              ],
            },
          },
        ],
      });
    },
  });
  const proxy = bridge(gateway.url + "v1", "local/model");
  try {
    const url = proxy.url + "/v1beta/models/room:streamGenerateContent";
    const post = (headers) =>
      fetch(url, { method: "POST", headers, body: "{}" });
    expect((await post({ Origin: "https://example.com" })).status).toBe(400);
    expect(count).toBe(0);
    expect((await post({})).status).toBe(502);
    expect(count).toBe(1);
  } finally {
    proxy.close();
    gateway.stop(true);
  }
});
