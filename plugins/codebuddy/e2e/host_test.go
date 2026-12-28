package extension_test

import (
	"os"
	"strings"
	"testing"

	"github.com/fishioon/aicat/internal/agent"
	"github.com/fishioon/aicat/internal/channelplugin"
	"github.com/fishioon/aicat/internal/extension"
	"github.com/fishioon/aicat/internal/provider"
)

func TestExternalCodeBuddy(t *testing.T) {
	home, ctx := t.TempDir(), t.Context()
	providers, err := provider.Open(home)
	if err != nil {
		t.Fatal(err)
	}
	runner := extension.NewAgentRunner(agent.Options{Runtime: agent.Runtime{Home: home, Providers: providers}})
	defer runner.Close()
	host, err := extension.New(ctx, home, runner, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer host.Close()
	id, err := host.InstallSource(ctx, channelplugin.SourceRequest{Source: os.Getenv("CODEBUDDY_PACKAGE")})
	if err != nil {
		t.Fatal(err)
	}
	if id != "codebuddy" {
		t.Fatalf("unexpected plugin ID %q", id)
	}
	r, err := runner.Plugins().ResolveAgent(id)
	if err != nil {
		t.Fatal(err)
	}
	if r.Agent.Protocol != "acp" || r.Agent.ModelAPI != "chat" {
		t.Fatalf("unexpected launch options for CodeBuddy %s: %+v", r.Version, r.Agent)
	}
	status := runner.Plugins().Statuses()[id]
	if !status.Installed || status.InstalledVersion != r.Version || status.Manifest.Name != "CodeBuddy" ||
		!strings.HasPrefix(status.Manifest.Icon, "data:image/") {
		t.Fatalf("incorrect display metadata for CodeBuddy %s", r.Version)
	}
	if err := host.Uninstall(ctx, id); err != nil {
		t.Fatal(err)
	}
	if _, err := runner.Plugins().ResolveAgent(id); err == nil {
		t.Fatal("agent still available after uninstall")
	}
}
