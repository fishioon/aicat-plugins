import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";

test("CodeBuddy uses only the granted MCP server and resumes with a fresh grant", async () => {
  const home = mkdtempSync(join(tmpdir(), "codebuddy-test-"));
  const calls = [],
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
      const chunks = [{ role: "assistant", content: "ok" }, {}].map(
        (delta, index) =>
          "data: " +
          JSON.stringify({
            id: "chatcmpl-1",
            object: "chat.completion.chunk",
            created: 1,
            model: body.model,
            choices: [
              { index: 0, delta, finish_reason: index ? "stop" : null },
            ],
          }) +
          "\n\n",
      );
      return new Response(chunks.join("") + "data: [DONE]\n\n", {
        headers: { "Content-Type": "text/event-stream" },
      });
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
            PATH: process.execPath.slice(0, process.execPath.lastIndexOf("/")),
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
        expect(result.stopReason).toBe("end_turn");
        expect(tokens).toContain("Bearer " + turn);
        expect(
          calls.some((body) =>
            JSON.stringify(body.messages).includes("test " + turn),
          ),
        ).toBe(true);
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
