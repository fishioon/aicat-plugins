package extension_test

import (
	"context"
	"crypto/sha512"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/fishioon/aicat/internal/agent"
	"github.com/fishioon/aicat/internal/channelplugin"
	"github.com/fishioon/aicat/internal/extension"
	"github.com/fishioon/aicat/internal/provider"
)

type object = map[string]any

// Package the extension with an older CLI, its pinned CLI, or a broken entry.
func pack(t *testing.T, version string) ([]byte, object) {
	t.Helper()
	src := os.Getenv("CLAUDE_PROJECT")
	dir := t.TempDir()
	read := func(name string) []byte {
		data, err := os.ReadFile(filepath.Join(src, name))
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	write := func(name string, b []byte) {
		if err := os.WriteFile(filepath.Join(dir, name), b, 0755); err != nil {
			t.Fatal(err)
		}
	}
	var pkg object
	if err := json.Unmarshal(read("package.json"), &pkg); err != nil {
		t.Fatal(err)
	}
	for _, name := range pkg["files"].([]any) {
		write(name.(string), read(name.(string)))
	}
	pkg["version"] = version
	switch version {
	case "0.0.1":
		pkg["dependencies"].(object)["@anthropic-ai/claude-code"] = "2.1.357"
	case "0.2.0":
		pkg["bin"].(object)["claude"] = "missing.mjs"
	}
	b, _ := json.Marshal(pkg)
	write("package.json", b)
	cmd := exec.Command("npm", "pack", "--silent", "--ignore-scripts")
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatal(err, string(out))
	}
	data, err := os.ReadFile(filepath.Join(dir, strings.TrimSpace(string(out))))
	if err != nil {
		t.Fatal(err)
	}
	return data, pkg
}

// Mirror npm metadata under the fixture registry. If metadata and tarballs
// name different registries, Bun rewrites the URLs on the next lock update.
func upstream(w http.ResponseWriter, r *http.Request) {
	const registry = "https://registry.npmjs.org"
	url := registry + r.URL.EscapedPath()
	if strings.HasSuffix(r.URL.Path, ".tgz") {
		http.Redirect(w, r, url, http.StatusTemporaryRedirect)
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), "GET", url, nil)
	if err != nil {
		http.Error(w, err.Error(), 502)
		return
	}
	req.Header.Set("Accept", "application/vnd.npm.install-v1+json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		http.Error(w, err.Error(), 502)
		return
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if err != nil || res.StatusCode != 200 {
		http.Error(w, "Cannot read npm metadata", 502)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	io.WriteString(w, strings.ReplaceAll(string(body), registry+"/", "http://"+r.Host+"/"))
}

func TestExternalClaude(t *testing.T) {
	const name = "@aicat/claude-code"
	var latest atomic.Value
	latest.Store("0.0.1")
	files := map[string][]byte{}
	versions := object{}
	registry := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if data, ok := files[r.URL.Path]; ok {
			w.Write(data)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/@anthropic-ai/claude-code") {
			upstream(w, r)
			return
		}
		if r.URL.Path != "/"+name {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-cache")
		json.NewEncoder(w).Encode(object{"name": name, "versions": versions, "dist-tags": object{"latest": latest.Load()}})
	}))
	defer registry.Close()
	for _, v := range []string{"0.0.1", "0.1.0", "0.2.0"} {
		path := "/claude-code-" + v + ".tgz"
		data, pkg := pack(t, v)
		files[path] = data
		sum := sha512.Sum512(data)
		pkg["dist"] = object{"tarball": registry.URL + path, "integrity": "sha512-" + base64.StdEncoding.EncodeToString(sum[:])}
		versions[v] = pkg
	}
	t.Setenv("AICAT_E2E_PLUGIN_REGISTRY", registry.URL)
	home := t.TempDir()
	var modelCalls, grants atomic.Int32
	var expected atomic.Value
	expected.Store("one")
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/models":
			io.WriteString(w, `{"data":[{"id":"fixture"}]}`)
		case "/v1/messages":
			b, _ := io.ReadAll(r.Body)
			if !strings.Contains(string(b), "probe-"+expected.Load().(string)) || !strings.Contains(string(b), "probe-one") {
				t.Error("missing current or previous turn")
			}
			modelCalls.Add(1)
			w.Header().Set("Content-Type", "text/event-stream")
			for _, event := range []string{
				`{"type":"message_start","message":{"id":"msg_test","model":"fixture","role":"assistant","type":"message","content":[],"stop_reason":null,"usage":{"input_tokens":8,"output_tokens":0}}}`,
				`{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`,
				`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}`,
				`{"type":"content_block_stop","index":0}`,
				`{"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}`,
				`{"type":"message_stop"}`,
			} {
				var e struct{ Type string }
				json.Unmarshal([]byte(event), &e)
				io.WriteString(w, "event: "+e.Type+"\ndata: "+event+"\n\n")
			}
		case "/mcp":
			if r.Method != "POST" {
				w.WriteHeader(405)
				return
			}
			if r.Header.Get("Authorization") != "Bearer "+expected.Load().(string) || r.Header.Get("X-Aicat-Room") != "local" {
				t.Error("wrong grant")
			}
			grants.Add(1)
			var req struct {
				Method string
				ID     any
				Params object
			}
			json.NewDecoder(r.Body).Decode(&req)
			if req.ID == nil {
				w.WriteHeader(202)
				return
			}
			result := object{"tools": []any{}}
			if req.Method == "initialize" {
				result = object{"protocolVersion": req.Params["protocolVersion"], "capabilities": object{"tools": object{}}, "serverInfo": object{"name": "test", "version": "1"}}
			}
			json.NewEncoder(w).Encode(object{"id": req.ID, "result": result, "jsonrpc": "2.0"})
		default:
			http.NotFound(w, r)
		}
	}))
	defer gateway.Close()
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	providers, err := provider.Open(home)
	must(err)
	id, err := providers.Save(ctx, provider.Input{Name: "Local", Key: "fixture", BaseURL: gateway.URL + "/v1"})
	must(err)
	opts := agent.Options{Runtime: agent.Runtime{Home: home, Providers: providers, ModelBaseURL: gateway.URL + "/v1", MCPURL: gateway.URL + "/mcp"}, IssueRoomToken: func(map[string]string) string { return expected.Load().(string) }}
	runner := extension.NewAgentRunner(opts)
	host, err := extension.New(ctx, home, runner, nil)
	must(err)
	defer host.Close()
	defer runner.Close()
	key, err := host.InstallSource(ctx, channelplugin.SourceRequest{Source: name})
	must(err)
	if key != "claude" {
		t.Fatal(key)
	}
	check := func(v string) {
		t.Helper()
		res, err := runner.Plugins().ResolveAgent(key)
		must(err)
		if res.Version != v || res.Agent.Protocol != "acp" || res.Agent.ModelAPI != "anthropic" {
			t.Fatal(res)
		}
		cmd := exec.Command(os.Getenv("AICAT_BUN"), "--no-install", "--no-env-file", res.Entry, "--version")
		cmd.Env = []string{"HOME=" + t.TempDir(), "PATH=" + filepath.Dir(os.Getenv("AICAT_BUN"))}
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatal(err, string(out))
		}
		expectedCLI := versions[v].(object)["dependencies"].(object)["@anthropic-ai/claude-code"].(string)
		if strings.TrimSpace(string(out)) != expectedCLI+" (Claude Code)" {
			t.Fatal("unexpected CLI", string(out))
		}
		t.Log("active", v, expectedCLI)
	}
	check("0.0.1")
	room := agent.RoomSession{Workspace: t.TempDir(), Headers: map[string]string{"X-Aicat-Room": "local"}}
	room.Agent, room.Model = key, id+"/fixture"
	var prev agent.SessionState
	turn := func(tag string) {
		t.Helper()
		expected.Store(tag)
		modelCalls.Store(0)
		grants.Store(0)
		c, cancel := context.WithTimeout(ctx, 45*time.Second)
		defer cancel()
		s, next, err := runner.Open(c, room, prev)
		must(err)
		defer s.Close()
		if next.ThreadID == "" || (prev.ThreadID != "" && prev.ThreadID != next.ThreadID) {
			t.Fatal("session changed")
		}
		must(s.Turn(c, tag, "probe-"+tag, nil))
		if modelCalls.Load() == 0 || grants.Load() == 0 {
			t.Fatal("missing Messages or MCP request")
		}
		prev = next
		t.Log("CLI + gateway + MCP", tag, next.ThreadID)
	}
	turn("one")
	latest.Store("0.1.0")
	must(host.Update(ctx, key))
	check("0.1.0")
	turn("two")
	must(host.Update(ctx, key))
	if !runner.Plugins().Operation(key).Unchanged {
		t.Fatal("reinstalled identical version")
	}
	t.Log("No changes on duplicate update")
	latest.Store("0.2.0")
	if err := host.Update(ctx, key); err == nil || !strings.Contains(err.Error(), "missing.mjs") {
		t.Fatalf("expected missing entry error, got %v", err)
	}
	t.Log("Broken update rejected")
	check("0.1.0")
	turn("three")
	must(host.Uninstall(ctx, key))
	if _, err := runner.Plugins().ResolveAgent(key); err == nil {
		t.Fatal("not uninstalled")
	}
	t.Log("Uninstalled")

	// A local tarball skips all lifecycle scripts. It must still resume the same thread.
	local := filepath.Join(t.TempDir(), "claude-code.tgz")
	must(os.WriteFile(local, files["/claude-code-0.1.0.tgz"], 0600))
	_, err = host.InstallSource(ctx, channelplugin.SourceRequest{Source: local})
	must(err)
	check("0.1.0")
	turn("local")
	must(host.Uninstall(ctx, key))
}
