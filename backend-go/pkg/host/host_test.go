package host

import (
	"os"
	"testing"
)

func TestShellResolvesOnHost(t *testing.T) {
	p, args := Shell()
	if p == "" {
		t.Fatal("empty shell")
	}
	if _, err := os.Stat(p); err != nil {
		// LookPath fallback
		t.Fatalf("host shell not found: %s (%v)", p, err)
	}
	t.Logf("host shell: %s %v", p, args)
}

func TestLookupTypstPandoc(t *testing.T) {
	if p, err := LookupBin("typst"); err != nil {
		t.Logf("typst missing on host (expected guidance): %v", err)
	} else {
		t.Logf("typst host binary: %s", p)
	}
	if p, err := LookupBin("pandoc"); err != nil {
		t.Logf("pandoc missing on host (expected guidance): %v", err)
	} else {
		t.Logf("pandoc host binary: %s", p)
	}
	// unknown binary must give guidance, proving app-only-calls contract
	if _, err := LookupBin("definitely-not-a-host-bin-xyz"); err == nil {
		t.Fatal("expected NotFoundError")
	}
}
