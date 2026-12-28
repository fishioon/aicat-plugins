package deepseek

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
)

func TestConcurrentProfiles(t *testing.T) {
	home := t.TempDir()
	const base = "http://127.0.0.1:8888/v1"
	launch := func(model string) (string, func()) {
		t.Helper()
		cmd := &exec.Cmd{Args: []string{"bun", "--no-install", "--no-env-file", "bin.js"}}
		cleanup, err := Configure(cmd, home, base, model)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(cleanup)
		if !slices.Contains(cmd.Env, "DSH_HOME="+filepath.Join(home, ".dsh")) ||
			!slices.Contains(cmd.Env, "AICAT_GATEWAY_KEY=aicat") {
			t.Fatal("expected an isolated, stable profile and local gateway key")
		}
		if len(cmd.Args) != 10 || cmd.Args[1] != "--preload" ||
			!slices.Equal(cmd.Args[3:9], []string{"--no-install", "--no-env-file", "bin.js", "--profile", "acp", "--patch"}) {
			t.Fatalf("unexpected CLI arguments %q", cmd.Args)
		}
		if b, err := os.ReadFile(cmd.Args[2]); err != nil || len(b) == 0 {
			t.Fatal("missing Bun preload")
		}
		patch := cmd.Args[9]
		b, err := os.ReadFile(patch)
		if err != nil {
			t.Fatal(err)
		}
		var rows []struct {
			ID       string
			Disabled bool
			Config   struct {
				Provider, Model string
				Providers       map[string]struct {
					API, BaseURL, APIKeyEnv string
					Headers                 map[string]string
					Models                  []struct{ ID, Name string }
				}
			}
		}
		if err := json.Unmarshal(b, &rows); err != nil || len(rows) != 4 {
			t.Fatalf("invalid patch: %s", b)
		}
		route := rows[1].Config.Providers["aicat"]
		if rows[0].ID != "ptc-runtime" || !rows[0].Disabled || rows[1].ID != "llm-pi-ai" ||
			route.API != "openai-completions" || route.BaseURL != base || route.APIKeyEnv != "AICAT_GATEWAY_KEY" ||
			route.Headers["X-Aicat-Agent"] != ID || len(route.Models) != 1 ||
			route.Models[0].ID != model || route.Models[0].Name != model {
			t.Fatalf("invalid gateway route: %s", b)
		}
		for i, id := range []string{"agent-default-model", "acp"} {
			row := rows[i+2]
			if row.ID != id || row.Config.Provider != "aicat" || row.Config.Model != model {
				t.Fatalf("invalid %s selection: %s", id, b)
			}
		}
		return patch, cleanup
	}
	first, stop := launch("a/one")
	second, _ := launch("b/two")
	stop()
	if _, err := os.Stat(filepath.Dir(first)); !os.IsNotExist(err) {
		t.Error("first launch files retained")
	}
	if _, err := os.Stat(second); err != nil {
		t.Error("cleanup affected the other session", err)
	}
}
