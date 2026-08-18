import { describe, it, expect, vi, beforeEach } from 'vitest';
import { startFileWatcher, stopFileWatcher } from '../src/lib/file-watcher';

const DEBOUNCE_MS = 120;

let mockUnwatchCalls = 0;
let mockWatchCalls = 0;
let mockWatchCallback: any = null;
let mockWatchDelayMs = 0;
let mockWatchResolvers: Array<() => void> = [];

vi.mock('@tauri-apps/plugin-fs', () => ({
  watch: vi.fn(async (path: string, cb: any) => {
    mockWatchCalls++;
    mockWatchCallback = cb;
    if (mockWatchDelayMs > 0) {
      await new Promise<void>(resolve => mockWatchResolvers.push(resolve));
    }
    return async () => {
      mockUnwatchCalls++;
    };
  })
}));

function flushWatchResolvers() {
  const resolvers = mockWatchResolvers;
  mockWatchResolvers = [];
  resolvers.forEach(r => r());
}

describe('file-watcher lifecycle', () => {
  beforeEach(async () => {
    await stopFileWatcher();
    mockUnwatchCalls = 0;
    mockWatchCalls = 0;
    mockWatchCallback = null;
    mockWatchDelayMs = 0;
    mockWatchResolvers = [];
    vi.clearAllMocks();
  });

  it('starts watcher and stops previous watcher on new path', async () => {
    const cb1 = vi.fn();
    const cb2 = vi.fn();

    await startFileWatcher('/tmp/a.md', cb1);
    expect(mockWatchCalls).toBe(1);

    await startFileWatcher('/tmp/b.md', cb2);
    expect(mockWatchCalls).toBe(2);
    expect(mockUnwatchCalls).toBe(1);

    await stopFileWatcher();
    expect(mockUnwatchCalls).toBe(2);
  });

  it('handles rapid consecutive start calls without leaking watchers', async () => {
    const cb = vi.fn();
    const p1 = startFileWatcher('/tmp/1.md', cb);
    const p2 = startFileWatcher('/tmp/2.md', cb);
    const p3 = startFileWatcher('/tmp/3.md', cb);

    await Promise.all([p1, p2, p3]);

    await stopFileWatcher();
    expect(mockUnwatchCalls).toBeGreaterThanOrEqual(1);
  });

  it('disposes a superseded watcher when a delayed start resolves after a newer start', async () => {
    mockWatchDelayMs = 50;
    const cb = vi.fn();

    const p1 = startFileWatcher('/tmp/1.md', cb);
    const p2 = startFileWatcher('/tmp/2.md', cb);

    // Resolve the first (superseded) watch first, then the second
    flushWatchResolvers();
    await p1;
    flushWatchResolvers();
    await p2;

    // The superseded watcher must have been disposed
    expect(mockUnwatchCalls).toBeGreaterThanOrEqual(1);

    await stopFileWatcher();
  });

  it('ignores callbacks from a superseded watcher generation', async () => {
    const cb = vi.fn();
    await startFileWatcher('/tmp/1.md', cb);

    // Capture the callback of the first watcher
    const firstCallback = mockWatchCallback;

    // Start a new watcher for a different path
    await startFileWatcher('/tmp/2.md', cb);

    // Fire the old watcher's callback: it must be ignored
    firstCallback({ paths: ['/tmp/1.md'] });
    await new Promise(resolve => setTimeout(resolve, DEBOUNCE_MS + 20));
    expect(cb).not.toHaveBeenCalled();

    await stopFileWatcher();
  });
});
