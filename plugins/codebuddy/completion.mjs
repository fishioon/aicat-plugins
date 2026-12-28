import { createInterface } from "node:readline";
import { Readable } from "node:stream";

// WorkBuddy always streams. Reassemble chat completions for JSON clients.
export async function collectChat(body) {
  const tools = [];
  const message = { role: "assistant", content: "" };
  const choice = { index: 0, message };
  const result = { object: "chat.completion", choices: [choice] };
  const invalid = Error("Incomplete WorkBuddy response");
  let size = 0;
  for await (const line of createInterface({ input: Readable.fromWeb(body) })) {
    if ((size += line.length) > 64 * 1024 * 1024) throw invalid;
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") {
      if (!result.id) throw invalid;
      if (tools.length) message.tool_calls = tools;
      choice.finish_reason ||= tools.length ? "tool_calls" : "stop";
      return result;
    }
    const event = JSON.parse(data);
    if (event.error) throw invalid;
    for (const k of ["id", "model", "created", "usage"])
      if (event[k] != null) result[k] = event[k];
    const c = event.choices?.[0];
    if (!c) continue;
    if (c.finish_reason) choice.finish_reason = c.finish_reason;
    message.content += c.delta?.content ?? "";
    for (const part of c.delta?.tool_calls ?? []) {
      const index = part.index ?? 0;
      if (!Number.isInteger(index) || index < 0 || index > tools.length)
        throw invalid;
      const tool = (tools[index] ??= {
        type: "function",
        function: { arguments: "" },
      });
      if (part.id) tool.id = part.id;
      if (part.function?.name) tool.function.name = part.function.name;
      tool.function.arguments += part.function?.arguments ?? "";
    }
  }
  throw invalid;
}
