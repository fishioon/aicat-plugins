// Package deepseek configures the official DeepSeek Harness ACP profile.
package deepseek

import (
	_ "embed"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
)

const (
	ID       = "dsh"
	NPM      = "@deepseek-ai/dsh"
	Version  = "0.4.0-rc.1"
	ModelAPI = "responses"
)

//go:embed bun-compat.js
var bunCompat []byte

// Configure routes the official CLI through the AICat gateway.
// Call the returned cleanup function after ACP initialization.
// Each process gets its own patch. The profile containing persisted sessions
// stays stable even when two Rooms select different models concurrently.
func Configure(p *exec.Cmd, home, base, model string) (func(), error) {
	route := map[string]any{
		"api": "openai-" + ModelAPI, "baseURL": base, "apiKeyEnv": "AICAT_GATEWAY_KEY",
		"headers": map[string]string{"X-Aicat-Agent": ID},
		"models":  []map[string]string{{"id": model, "name": model}},
	}
	selection := map[string]string{"provider": "aicat", "model": model}
	patch := []map[string]any{
		// ACP uses native tool calls. Its optional run_code worker needs Node's module.registerHooks.
		{"id": "ptc-runtime", "disabled": true},
		{"id": "llm-pi-ai", "config": map[string]any{"providers": map[string]any{"aicat": route}}},
		{"id": "agent-default-model", "config": selection},
		{"id": "acp", "config": selection},
	}
	data, err := json.Marshal(patch)
	if err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp(home, "launch-")
	if err != nil {
		return nil, err
	}
	remove := func() { _ = os.RemoveAll(dir) }
	preload := filepath.Join(dir, "bun-compat.js")
	profile := filepath.Join(dir, "gateway.yml")
	if err = os.WriteFile(preload, bunCompat, 0600); err == nil {
		err = os.WriteFile(profile, data, 0600)
	}
	if err != nil {
		remove()
		return nil, err
	}
	p.Env = append(p.Env, "DSH_HOME="+filepath.Join(home, ".dsh"), "AICAT_GATEWAY_KEY=aicat")
	p.Args = append([]string{p.Args[0], "--preload", preload}, p.Args[1:]...)
	p.Args = append(p.Args, "--profile", "acp", "--patch", profile)
	return remove, nil
}
