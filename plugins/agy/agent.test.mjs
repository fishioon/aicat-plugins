import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";

test("Antigravity uses only the granted MCP server and resumes with a fresh grant", async () => {
  const home = mkdtempSync(join(tmpdir(), "agy-test-"));
  const replies = [],
    calls = [],
    tokens = [];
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
          const { name, arguments: args } = body.params;
          replies.push({ name, arguments: args });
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
                    name: "messages_send",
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
      calls.push(body);
      if (calls.length === 1)
        return Response.json({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    id: "local-tool",
                    type: "function",
                    function: {
                      name: "call_mcp_tool",
                      arguments: JSON.stringify({
                        ServerName: "aicat",
                        ToolName: "messages_send",
                        Arguments: { text: "local fixture" },
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      if (
        new URL(req.url).pathname !== "/v1/chat/completions" ||
        body.model !== "@example/abc"
      )
        return new Response(null, { status: 404 });
      return Response.json({ choices: [{ message: { content: "ok" } }] });
    },
  });
  let id;
  try {
    for (const turn of ["one", "two"]) {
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
            PATH: dirname(process.execPath),
            LANG: "en_US.UTF-8",
            AICAT_MODEL: "@example/abc",
            AICAT_MODEL_API: "chat",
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
        const result = await rpc("session/prompt", {
          sessionId: id,
          prompt: [{ type: "text", text: "test " + turn }],
        });
        expect(replies.splice(0)).toEqual([
          { name: "messages_send", arguments: { text: "local fixture" } },
        ]);
        expect(
          calls.some((body) =>
            body.messages.some(
              (m) => m.role === "tool" && m.content.includes("fixture receipt"),
            ),
          ),
        ).toBe(true);
        expect(result.stopReason).toBe("end_turn");
        expect(tokens).toContain("Bearer " + turn);
        if (turn === "two") expect(tokens).not.toContain("Bearer one");
        tokens.length = 0;
        expect(calls.some((body) => body.tools?.length)).toBe(true);
        if (turn === "two")
          expect(
            calls.some((body) =>
              JSON.stringify(body.messages).includes("test one"),
            ),
          ).toBe(true);
        expect(
          calls.some((body) =>
            JSON.stringify(body.messages).includes("test " + turn),
          ),
        ).toBe(true);
        calls.length = 0;
        expect(
          existsSync(join(home, id, "home/.gemini/config/mcp_config.json")),
        ).toBe(false);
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
