#!/usr/bin/env bun
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

const cli = join(
  dirname(
    Bun.resolveSync("@tencent-ai/codebuddy-code/package.json", import.meta.dir),
  ),
  "bin/codebuddy",
);
const {
  HOME,
  AICAT_MODEL: model,
  AICAT_MODEL_BASE_URL: base,
  AICAT_MODEL_API: api,
} = process.env;
const validID = (id) =>
  typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const send = (data) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...data }) + "\n");
let session, child;

function begin(params, resume) {
  if (session || !model || !base || api !== "chat") throw Error();
  const server = params.mcpServers.find(
    (s) => s.name === "aicat" && s.type === "http",
  );
  const headers = Object.fromEntries(
    server.headers.map(({ name, value }) => [name, value]),
  );
  if (!headers.Authorization?.startsWith("Bearer ") || !headers["X-Aicat-Room"])
    throw Error();
  const id = resume ? params.sessionId : crypto.randomUUID();
  if (!validID(id)) throw Error();
  const home = join(HOME, id, "home");
  const cwd = join(HOME, id, "room");
  const cfg = join(home, ".codebuddy");
  for (const dir of [cwd, cfg, join(home, "tmp")])
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  session = {
    id,
    home,
    cwd,
    cfg,
    mcp: { mcpServers: { aicat: { type: "http", url: server.url, headers } } },
  };
  return {
    sessionId: id,
    models: {
      currentModelId: model,
      availableModels: [{ modelId: model, name: model }],
    },
  };
}

async function prompt(params) {
  if (child || !session || params.sessionId !== session.id) throw Error();
  const { home, cwd, cfg, mcp } = session;
  const text = params.prompt
    .map((part) => {
      if (part.type !== "text") throw Error();
      return part.text;
    })
    .join("\n");
  const resume = join(home, "resume");
  const models = join(cfg, "models.json");
  const file = join(home, "mcp.json");
  const args = [
    "--model",
    "custom-local:" + model,
    "--strict-mcp-config",
    "--mcp-config",
    file,
    "--tools",
    "",
    "--allowedTools",
    "mcp__aicat__*",
    "--permission-mode",
    "dontAsk",
    "--output-format",
    "stream-json",
  ];
  if (existsSync(resume)) {
    const previous = readFileSync(resume, "utf8");
    if (!validID(previous)) throw Error();
    args.push("--resume", previous);
  }
  const env = {
    ...process.env,
    HOME: home,
    TMPDIR: join(home, "tmp"),
    DISABLE_AUTOUPDATER: "1",
    ENABLE_TOOL_SEARCH: "false",
    CODEBUDDY_DEFER_TOOL_LOADING: "false",
    CODEBUDDY_CONFIG_DIR: cfg,
  };
  try {
    writeFileSync(file, JSON.stringify(mcp), { mode: 0o600 });
    writeFileSync(
      models,
      JSON.stringify({
        models: [
          {
            id: model,
            name: model,
            vendor: "aicat",
            url: base + "/chat/completions",
            apiKey: "aicat",
            maxInputTokens: 128000,
            maxOutputTokens: 8192,
            supportsToolCall: true,
            supportsImages: true,
          },
        ],
      }),
      { mode: 0o600 },
    );
    child = Bun.spawn(
      [process.execPath, "--no-install", "--no-env-file", cli, ...args, "-p"],
      {
        env,
        cwd,
        stdin: new Blob([text]),
        stdout: "pipe",
        stderr: "ignore",
      },
    );
    let result;
    for await (const line of createInterface({
      input: Readable.fromWeb(child.stdout),
    })) {
      if (!line.startsWith("{")) continue;
      const event = JSON.parse(line);
      if (event.type === "result") result = event;
    }
    if (
      (await child.exited) !== 0 ||
      result?.subtype !== "success" ||
      result.is_error ||
      !validID(result.session_id)
    )
      throw Error();
    writeFileSync(resume + ".new", result.session_id, { mode: 0o600 });
    renameSync(resume + ".new", resume);
    return { stopReason: "end_turn" };
  } finally {
    child?.kill();
    child = undefined;
    for (const p of [file, models]) rmSync(p, { force: true });
  }
}

async function dispatch({ method, params, id }) {
  try {
    let result;
    switch (method) {
      case "initialize":
        result = {
          protocolVersion: 1,
          agentCapabilities: {
            mcpCapabilities: { http: true },
            sessionCapabilities: { resume: {} },
          },
        };
        break;
      case "session/new":
      case "session/resume":
        result = begin(params, method === "session/resume");
        break;
      case "session/prompt":
        result = await prompt(params);
        break;
      case "session/cancel":
        if (params.sessionId === session?.id) child?.kill();
        return;
      default:
        if (id != null)
          send({ id, error: { code: -32601, message: "Unknown method" } });
        return;
    }
    if (id != null) send({ id, result });
  } catch {
    if (id != null)
      send({
        id,
        error: { code: -32000, message: "CodeBuddy Code command failed" },
      });
  }
}
const input = createInterface({ input: process.stdin });
input.on("line", (line) => dispatch(JSON.parse(line)));
input.on("close", () => child?.kill());
process.on("SIGTERM", () => {
  child?.kill();
  input.close();
});
