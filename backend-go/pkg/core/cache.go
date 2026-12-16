package core

import (
	"sync"
	"time"
)

// workspaceTTL bounds how long derived workspace scans (tags, graph, file lists,
// bibliographies) may be reused. Mutations performed through Service and watched
// filesystem events clear the cache immediately; unwatched external edits become
// visible within this window.
const workspaceTTL = 2 * time.Second

type cachedValue struct {
	value   any
	expires time.Time
}

type analysisCache struct {
	mu      sync.Mutex
	ttl     time.Duration
	entries map[string]cachedValue
}

func newAnalysisCache(ttl time.Duration) *analysisCache {
	return &analysisCache{ttl: ttl, entries: map[string]cachedValue{}}
}

func (c *analysisCache) get(key string) (any, bool) {
	if c == nil {
		return nil, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[key]
	if !ok || (!e.expires.IsZero() && time.Now().After(e.expires)) {
		if ok {
			delete(c.entries, key)
		}
		return nil, false
	}
	return e.value, true
}

func (c *analysisCache) set(key string, value any) {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	expires := time.Time{}
	if c.ttl > 0 {
		expires = time.Now().Add(c.ttl)
	}
	c.entries[key] = cachedValue{value: value, expires: expires}
}

func (c *analysisCache) clear() {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries = map[string]cachedValue{}
}
