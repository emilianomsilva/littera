package paths

import "testing"

func TestValidate(t *testing.T) {
	if err := ValidatePath("/home/user/doc.md"); err != nil {
		t.Fatal(err)
	}
	if err := ValidatePath("relative/doc.md"); err == nil {
		t.Fatal("should reject relative")
	}
	if err := ValidatePath(""); err == nil {
		t.Fatal("should reject empty")
	}
	if err := ValidatePath("/home/user/../../etc/passwd"); err == nil {
		t.Fatal("should reject ..")
	}
}

func TestFilter(t *testing.T) {
	args := []string{"littera", "/tmp/doc.md", "/tmp/script.sh"}
	f := FilterOpenableArgs(args)
	if len(f) != 1 || f[0] != "/tmp/doc.md" {
		t.Fatalf("got %v", f)
	}
	if got := StripFileURL("/tmp/100%20percent.md"); got != "/tmp/100%20percent.md" {
		t.Fatalf("plain path mangled: %q", got)
	}
	if got := StripFileURL("file:///C:/Users/doc%201.md"); got != "C:/Users/doc 1.md" {
		t.Fatalf("windows file URL failed: %q", got)
	}
}
