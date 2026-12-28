package extension_test

import (
	"crypto/sha512"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/fishioon/aicat/internal/agent"
	"github.com/fishioon/aicat/internal/channelplugin"
	"github.com/fishioon/aicat/internal/extension"
	"github.com/fishioon/aicat/internal/provider"
)

type object = map[string]any

// Build a real npm tarball and two synthetic updates. Never publish anything.
func pack(t *testing.T, version string, fail bool) []byte {
	t.Helper()
	src := os.Getenv("AGY_PROJECT")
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
	if fail {
		pkg["scripts"].(object)["postinstall"] = "bun -e 'process.exit(23)'"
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
	return data
}

func TestExternalAGY(t *testing.T) {
	const name = "@aicat/agy"
	var latest atomic.Value
	latest.Store("0.1.0")
	files := map[string][]byte{}
	versions := object{}
	registry := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if data, ok := files[r.URL.Path]; ok {
			w.Write(data)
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
	for _, v := range []string{"0.1.0", "0.2.0", "0.3.0"} {
		path := "/agy-" + v + ".tgz"
		data := pack(t, v, v == "0.3.0")
		files[path] = data
		sum := sha512.Sum512(data)
		versions[v] = object{"name": name, "version": v, "dist": object{"tarball": registry.URL + path, "integrity": "sha512-" + base64.StdEncoding.EncodeToString(sum[:])}}
	}
	t.Setenv("AICAT_E2E_PLUGIN_REGISTRY", registry.URL)
	home := t.TempDir()
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	providers, err := provider.Open(home)
	must(err)
	opts := agent.Options{Runtime: agent.Runtime{Home: home, Providers: providers}}
	runner := extension.NewAgentRunner(opts)
	host, err := extension.New(ctx, home, runner, nil)
	must(err)
	defer host.Close()
	defer runner.Close()
	key, err := host.InstallSource(ctx, channelplugin.SourceRequest{Source: name})
	must(err)
	if key != "agy" {
		t.Fatal(key)
	}
	check := func(v string) {
		t.Helper()
		res, err := runner.Plugins().ResolveAgent(key)
		must(err)
		if res.Version != v || res.Agent.Protocol != "acp" || res.Agent.ModelAPI != "" || res.ACP == nil || !res.ACP.NativeOnly {
			t.Fatal(res)
		}
		t.Log("active", v)
	}
	check("0.1.0")
	verifyAuth := func() {
		t.Helper()
		info, err := host.ACPAccount(ctx, key, "status", "")
		must(err)
		if len(info.Methods) == 0 {
			t.Fatal("missing native login methods")
		}
		if err := host.SetACPSource(ctx, key, true); err == nil {
			t.Fatal("unsupported gateway accepted")
		}
		t.Log("native ACP authentication methods:", len(info.Methods))
	}
	verifyAuth()
	latest.Store("0.2.0")
	must(host.Update(ctx, key))
	check("0.2.0")
	verifyAuth()
	must(host.Update(ctx, key))
	if !runner.Plugins().Operation(key).Unchanged {
		t.Fatal("reinstalled identical version")
	}
	latest.Store("0.3.0")
	if err := host.Update(ctx, key); err == nil || !strings.Contains(err.Error(), "23") {
		t.Fatalf("expected postinstall failure, got %v", err)
	}
	check("0.2.0")
	verifyAuth()
	must(host.Uninstall(ctx, key))
	if _, err := runner.Plugins().ResolveAgent(key); err == nil {
		t.Fatal("not uninstalled")
	}
	t.Log("Uninstalled")

	// The exact archive whose postinstall failed above must receive no
	// lifecycle permissions when imported by path, regardless of its name.
	local := filepath.Join(t.TempDir(), "agy.tgz")
	must(os.WriteFile(local, files["/agy-0.3.0.tgz"], 0600))
	_, err = host.InstallSource(ctx, channelplugin.SourceRequest{Source: local})
	must(err)
	check("0.3.0")
	must(host.Uninstall(ctx, key))
	t.Log("Local archive skipped postinstall")
}
