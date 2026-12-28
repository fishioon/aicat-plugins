import { test, expect } from "bun:test";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  copyFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Mirror a hoisted npm installation and replace only the vendor OAuth hooks.
test("browser authorization, catalog, JSON and SSE requests, sign-out", () => {
  const root = mkdtempSync(join(tmpdir(), "workbuddy-provider-"));
  const vendor = join(
    root,
    "node_modules/@magpie-community/opencode-workbuddy-auth",
  );
  const pkg = join(root, "node_modules/@aicat/codebuddy");
  try {
    for (const dir of [vendor, pkg]) mkdirSync(dir, { recursive: true });
    for (const file of ["provider.mjs", "completion.mjs"])
      copyFileSync(join(import.meta.dir, file), join(pkg, file));
    writeFileSync(
      join(vendor, "package.json"),
      JSON.stringify({ main: "opencode2.mjs" }),
    );
    writeFileSync(join(vendor, "opencode2.mjs"), "");
    writeFileSync(
      join(vendor, "opencode.mjs"),
      `
 export function WorkBuddyAuthPlugin(){
 return {
  config(cfg){cfg.provider={workbuddy:{api:"https://example.org"}}},
  provider:{models:()=>({alpha:{name:"Alpha"},unsupported:{tool_call:false}})},
  auth:{
   methods:[{type:"oauth",label:"Login (browser)",authorize:()=>({method:"auto",url:"https://example.org/login",callback:()=>({type:"success"})})}],
   loader:()=>({fetch:(url,opts)=>{
    const q=JSON.parse(opts.body);
    if(!q.stream||q.model!=="alpha")throw Error();
    return new Response('data: {"id":"a","choices":[{"delta":{"content":"hello"}}]}\\n\\ndata: [DONE]\\n\\n',{headers:{"content-type":"text/event-stream"}})
   }})
  }
 };
 }`,
    );
    const invoke = (q) => {
      const result = Bun.spawnSync(
        [
          process.execPath,
          "--no-install",
          "--no-env-file",
          join(pkg, "provider.mjs"),
        ],
        {
          cwd: root,
          env: { HOME: root },
          stdin: Buffer.from(JSON.stringify(q)),
        },
      );
      expect(result.exitCode).toBe(0);
      return result.stdout.toString().trim().split("\n");
    };
    const [url, list] = invoke({ action: "login" });
    expect(JSON.parse(url).url).toBe("https://example.org/login");
    expect(JSON.parse(list).models.map((x) => x.model)).toEqual(["alpha"]);
    expect(invoke({ action: "models" })).toEqual([list]);
    const chat = (stream) =>
      invoke({
        action: "request",
        api: "chat",
        model: "alpha",
        body: { stream },
      });
    const [header, response] = chat(false);
    expect(JSON.parse(header)).toEqual({ status: 200, stream: false });
    expect(JSON.parse(response).choices[0].message.content).toBe("hello");
    const data = chat(true);
    expect(JSON.parse(data[0])).toEqual({ status: 200, stream: true });
    expect(data.at(-1)).toBe("data: [DONE]");
    expect(JSON.parse(invoke({ action: "logout" })[0]).status).toBe(200);
    expect(existsSync(join(root, "account.json"))).toBe(false);
    expect(JSON.parse(invoke({ action: "models" })[0]).status).toBe(401);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
