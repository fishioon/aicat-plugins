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
import { join } from "node:path";
import { bridge } from "./gemini.mjs";

const cli = join(
  import.meta.dir,
  "vendor",
  process.platform === "win32" ? "agy.exe" : "agy",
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
  if (session || !model || !base || api !== "chat" || !HOME) throw Error();
  const server = params.mcpServers.find(
    (s) => s.type === "http" && s.name === "aicat",
  );
  const headers = Object.fromEntries(
    server.headers.map(({ name, value }) => [name, value]),
  );
  if (!headers.Authorization?.startsWith("Bearer ") || !headers["X-Aicat-Room"])
    throw Error();
  const id = resume ? params.sessionId : crypto.randomUUID();
  if (!validID(id)) throw Error();
  const home = join(HOME, id, "home"),
    cwd = join(HOME, id, "room");
  for (const dir of [cwd, join(home, "tmp"), join(home, ".gemini/config")])
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  session = {
    id,
    home,
    cwd,
    mcp: { mcpServers: { aicat: { serverUrl: server.url, headers } } },
  };
  return {
    sessionId: id,
    models: {
      currentModelId: model,
      availableModels: [{ modelId: model, name: model }],
    },
  };
}

const settings = {
  modelProvider: "gemini",
  customModelsConfig: {
    customModels: {
      "aicat/room": {
        apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
        modelName: "room",
      },
    },
  },
  permissions: {
    allow: ["mcp(aicat/*)"],
    deny: ["command(*)", "read_file(*)", "write_file(*)"],
  },
};

async function prompt(params) {
  if (child || !session || params.sessionId !== session.id) throw Error();
  const { home, cwd, mcp } = session;
  const text = params.prompt
    .map((p) => {
      if (p.type !== "text") throw Error();
      return p.text;
    })
    .join("\n");
  const resume = join(home, "resume");
  const file = join(home, ".gemini/config/mcp_config.json"),
    config = join(home, "agy.json");
  const args = [
    "--settings",
    config,
    "--model",
    "aicat/room",
    "--sandbox",
    "--disable-slash-commands",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
  ];
  if (existsSync(resume)) {
    const previous = readFileSync(resume, "utf8");
    if (!validID(previous)) throw Error();
    args.push("--conversation", previous);
  }
  const proxy = bridge(base, model);
  try {
    writeFileSync(file, JSON.stringify(mcp), { mode: 0o600 });
    writeFileSync(config, JSON.stringify(settings), { mode: 0o600 });
    const tmp = join(home, "tmp");
    const env = {
      PATH: process.env.PATH,
      LANG: "en_US.UTF-8",
      HOME: home,
      TMPDIR: tmp,
      AGY_CLI_DISABLE_AUTO_UPDATE: "1",
      GEMINI_API_KEY: "aicat",
      GOOGLE_GEMINI_BASE_URL: proxy.url,
    };
    if (process.platform === "win32") {
      Object.assign(env, {
        USERPROFILE: home,
        TEMP: tmp,
        TMP: tmp,
        APPDATA: join(home, "AppData/Roaming"),
        LOCALAPPDATA: join(home, "AppData/Local"),
      });
      for (const key of ["SystemRoot", "SystemDrive", "WINDIR", "PATHEXT"])
        env[key] = process.env[key];
    }
    const input =
      JSON.stringify({ event: "user", message: { content: text } }) + "\n";
    child = Bun.spawn([cli, ...args], {
      env,
      cwd,
      stdin: new Blob([input]),
      stdout: "pipe",
      stderr: "ignore",
    });
    let result;
    for await (const line of createInterface({
      input: Readable.fromWeb(child.stdout),
    })) {
      if (!line.startsWith("{")) continue;
      const event = JSON.parse(line);
      if (event.event === "result") result = event.result;
    }
    if (
      (await child.exited) !== 0 ||
      result?.status !== "SUCCESS" ||
      !validID(result?.conversation_id)
    )
      throw Error();
    writeFileSync(resume + ".new", result.conversation_id, { mode: 0o600 });
    renameSync(resume + ".new", resume);
    return { stopReason: "end_turn" };
  } finally {
    child?.kill();
    child = undefined;
    proxy.close();
    for (const path of [file, config]) rmSync(path, { force: true });
  }
}

async function dispatch({ method, params, id }) {
  try {
    let result;
    switch (method) {
      case "initialize":
        if (!existsSync(cli)) {
          send({
            id,
            error: {
              code: -32000,
              message:
                "Missing Antigravity CLI. Install @aicat/agy by package name from npm.",
            },
          });
          return;
        }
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
        error: { code: -32000, message: "Antigravity CLI command failed" },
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
