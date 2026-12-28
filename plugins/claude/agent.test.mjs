import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";

test("Claude Code uses scoped MCP tools, resumes with a fresh grant, and cancels", async () => {
  const home = mkdtempSync(join(tmpdir(), "claude-test-"));
  const replies = [],
    calls = [],
    tokens = [];
  const started = Promise.withResolvers();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (req.method !== "POST") return new Response(null, { status: 405 });
      const body = await req.json();
      if (new URL(req.url).pathname === "/mcp") {
        tokens.push(req.headers.get("authorization"));
        if (body.id == null) return new Response(null, { status: 202 });
        if (body.method === "tools/call") {
          replies.push({
            name: body.params.name,
            args: body.params.arguments,
            room: req.headers.get("X-Aicat-Room"),
          });
          return Response.json({
            jsonrpc: "2.0",
            id: body.id,
            result: { content: [{ type: "text", text: "fixture receipt" }] },
          });
        }
        const result =
          body.method === "initialize"
            ? {
                protocolVersion: body.params.protocolVersion,
                capabilities: { tools: {} },
                serverInfo: { name: "test", version: "1" },
              }
            : {
                tools: [
                  {
                    name: "fixture_echo",
                    description: "reply",
                    inputSchema: {
                      type: "object",
                      properties: { text: { type: "string" } },
                    },
                  },
                ],
              };
        return Response.json({ jsonrpc: "2.0", id: body.id, result });
      }
      if (new URL(req.url).pathname !== "/v1/messages")
        return new Response(null, { status: 404 });
      if (JSON.stringify(body.messages.at(-1)).includes("test cancel")) {
        started.resolve();
        return new Response(
          new ReadableStream({
            start(ctrl) {
              req.signal.addEventListener("abort", () => ctrl.close(), {
                once: true,
              });
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      calls.push(body);
      const invoke = calls.length === 1;
      const chunks = [
        {
          type: "message_start",
          message: {
            id: "msg_fixture",
            model: body.model,
            role: "assistant",
            type: "message",
            content: [],
            stop_reason: null,
            usage: { input_tokens: 8, output_tokens: 0 },
          },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: invoke
            ? {
                type: "tool_use",
                id: "tool_" + body.messages.length,
                name: "mcp__aicat__fixture_echo",
                input: {},
              }
            : { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: invoke
            ? {
                type: "input_json_delta",
                partial_json: JSON.stringify({ text: "echo" }),
              }
            : { type: "text_delta", text: "ok" },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: {
            stop_reason: invoke ? "tool_use" : "end_turn",
            stop_sequence: null,
          },
          usage: { output_tokens: 1 },
        },
        { type: "message_stop" },
      ];
      return new Response(
        chunks
          .map(
            (c) => "event: " + c.type + "\ndata: " + JSON.stringify(c) + "\n\n",
          )
          .join(""),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  });
  let id;
  try {
    for (const turn of ["one", "two", "cancel"]) {
      const child = Bun.spawn(
        [
          process.execPath,
          "--no-install",
          "--no-env-file",
          join(import.meta.dir, "agent.mjs"),
        ],
        {
          env: {
            HOME: home,
            TMPDIR: tmpdir(),
            PATH: process.execPath.slice(0, process.execPath.lastIndexOf("/")),
            LANG: "en_US.UTF-8",
            AICAT_MODEL: "@example/abc",
            AICAT_MODEL_API: "anthropic",
            AICAT_MODEL_BASE_URL: server.url + "v1",
          },
          stdin: "pipe",
          stdout: "pipe",
          stderr: "inherit",
        },
      );
      const lines = createInterface({ input: Readable.fromWeb(child.stdout) })[
        Symbol.asyncIterator
      ]();
      let i = 0;
      async function rpc(method, params) {
        child.stdin.write(
          JSON.stringify({ jsonrpc: "2.0", id: ++i, method, params }) + "\n",
        );
        child.stdin.flush();
        const response = JSON.parse((await lines.next()).value);
        expect(response.error).toBeUndefined();
        return response.result;
      }
      try {
        await rpc("initialize", { protocolVersion: 1 });
        const session = await rpc(id ? "session/resume" : "session/new", {
          sessionId: id,
          cwd: home,
          mcpServers: [
            {
              type: "http",
              name: "aicat",
              url: server.url + "mcp",
              headers: [
                { name: "Authorization", value: "Bearer " + turn },
                { name: "X-Aicat-Room", value: "local" },
              ],
            },
          ],
        });
        id ??= session.sessionId;
        expect(session.sessionId).toBe(id);
        const pending = rpc("session/prompt", {
          sessionId: id,
          prompt: [{ type: "text", text: "test " + turn }],
        });
        if (turn === "cancel") {
          await started.promise;
          child.stdin.write(
            JSON.stringify({
              jsonrpc: "2.0",
              method: "session/cancel",
              params: { sessionId: id },
            }) + "\n",
          );
          child.stdin.flush();
          expect((await pending).stopReason).toBe("cancelled");
          expect(existsSync(join(home, id, "home/mcp.json"))).toBe(false);
          continue;
        }
        const result = await pending;
        expect(result.stopReason).toBe("end_turn");
        expect(replies.splice(0)).toEqual([
          { name: "fixture_echo", args: { text: "echo" }, room: "local" },
        ]);
        expect([...new Set(tokens.splice(0))]).toEqual(["Bearer " + turn]);
        expect(calls[0].model).toBe("@example/abc");
        expect(calls[0].tools.map((t) => t.name)).toEqual([
          "mcp__aicat__fixture_echo",
        ]);
        expect(JSON.stringify(calls[1].messages.at(-1))).toContain(
          "fixture receipt",
        );
        if (turn === "two")
          expect(JSON.stringify(calls[0].messages)).toContain("test one");
        expect(
          calls.some((body) =>
            JSON.stringify(body.messages).includes("test " + turn),
          ),
        ).toBe(true);
        calls.length = 0;
        expect(existsSync(join(home, id, "home/mcp.json"))).toBe(false);
        expect(
          readFileSync(join(home, id, "home/resume"), "utf8"),
        ).toBeTruthy();
      } finally {
        child.stdin.end();
        await child.exited;
      }
    }
  } finally {
    server.stop(true);
    rmSync(home, { recursive: true, force: true });
  }
}, 60000);
