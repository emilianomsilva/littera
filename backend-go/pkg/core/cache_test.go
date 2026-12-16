package core

import (
	"testing"
	"time"
)

func TestAnalysisCacheTTLAndClear(t *testing.T) {
	c := newAnalysisCache(10 * time.Millisecond)
	c.set("k", 42)
	if v, ok := c.get("k"); !ok || v.(int) != 42 {
		t.Fatalf("expected cache hit, got %v %v", v, ok)
	}
	time.Sleep(20 * time.Millisecond)
	if _, ok := c.get("k"); ok {
		t.Fatal("expected cache entry to expire")
	}

	c.set("a", 1)
	c.set("b", 2)
	c.clear()
	if _, ok := c.get("a"); ok {
		t.Fatal("expected clear to remove entries")
	}
}
