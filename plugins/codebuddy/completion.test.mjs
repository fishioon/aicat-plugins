import { test, expect } from "bun:test";
import { collectChat } from "./completion.mjs";
test("reject truncation, join tool arguments and preserve usage", async () => {
  const data =
    'data: {"id":"c","model":"work","choices":[{"delta":{"content":"hello","tool_calls":[]}}]}\n\ndata: {"id":"c","choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"read","arguments":"{"}}]}}]}\n\ndata: {"id":"c","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"}"}}]}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":4}}\n\n';
  await expect(collectChat(new Response(data).body)).rejects.toThrow();
  const r = await collectChat(new Response(data + "data: [DONE]\n").body);
  expect(r.choices[0].finish_reason).toBe("tool_calls");
  expect(r.choices[0].message.content).toBe("hello");
  expect(r.choices[0].message.tool_calls[0].function.arguments).toBe("{}");
  expect(r.usage.prompt_tokens).toBe(11);
});
