package plugin

import (
	"container/list"
	"sync"
)

// Archive cache budget. A cached archive is the compressed codeload download; larger archives are streamed uncached.
const (
	maxCachedArchive   = 32 << 20
	archiveCacheBudget = 128 << 20
)

// archiveCache keeps recently downloaded GitHub archives by repository and commit. A commit's archive never changes,
// so entries never go stale; the byte budget evicts the least recently used. Entries of one marketplace repository
// share one archive, so browsing and installing several of them downloads it once.
type archiveCache struct {
	mu    sync.Mutex
	size  int
	order *list.List
	items map[string]*list.Element
}

type cachedArchive struct {
	key  string
	data []byte
}

// newArchiveCache creates an empty cache.
func newArchiveCache() *archiveCache {
	return &archiveCache{order: list.New(), items: map[string]*list.Element{}}
}

// get returns a cached archive and marks it recently used. Callers must not modify the returned bytes.
func (c *archiveCache) get(key string) ([]byte, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	element, ok := c.items[key]
	if !ok {
		return nil, false
	}
	c.order.MoveToFront(element)
	return element.Value.(*cachedArchive).data, true
}

// put stores an archive, evicting the least recently used ones beyond the budget.
func (c *archiveCache) put(key string, data []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, ok := c.items[key]; ok || len(data) > maxCachedArchive {
		return
	}
	c.items[key] = c.order.PushFront(&cachedArchive{key: key, data: data})
	c.size += len(data)
	for c.size > archiveCacheBudget {
		oldest := c.order.Back()
		entry := oldest.Value.(*cachedArchive)
		c.order.Remove(oldest)
		delete(c.items, entry.key)
		c.size -= len(entry.data)
	}
}
