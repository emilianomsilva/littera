import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  tabsList, activeTabId, currentFileText, currentFilePath, currentFileName,
  createNewTab, openFileInTab, closeTab, detachTab, isTabDirty, isActiveTabDirty,
  markTabSaved, setCloseTabGuard, setDetachTabGuard, saveSession, loadSession, onTabSwitch, switchTab,
  isAnyTabDirty, getDirtyTabs
} from '../src/stores/content';
import { get } from 'svelte/store';

let mockInvokeFail = false;
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => {
    if (mockInvokeFail) throw new Error('Native window creation failed');
    return null;
  })
}));

describe('content store', () => {
  beforeEach(() => {
    localStorage.clear();
    mockInvokeFail = false;
    // Reset the store back to a single empty untitled tab.
    tabsList.set([]);
    createNewTab();
    currentFileText.set('');
    currentFilePath.set(null);
    currentFileName.set('Untitled.md');
    setCloseTabGuard(null);
    setDetachTabGuard(null);
  });

  it('starts with one empty untitled tab', () => {
    expect(get(tabsList)).toHaveLength(1);
    expect(get(tabsList)[0].name).toBe('Untitled.md');
    expect(get(currentFileText)).toBe('');
  });

  it('createNewTab adds a tab and switches to it', () => {
    const id = createNewTab('hello', null, 'a.md');
    expect(get(tabsList)).toHaveLength(2);
    expect(get(activeTabId)).toBe(id);
    expect(get(currentFileText)).toBe('hello');
  });

  it('openFileInTab reuses a tab for the same path', () => {
    createNewTab('first', '/tmp/one.md', 'one.md');
    openFileInTab('second', '/tmp/one.md', 'one.md');
    expect(get(tabsList)).toHaveLength(2);
    expect(get(tabsList).find(t => t.path === '/tmp/one.md')?.text).toBe('second');
  });

  it('openFileInTab with a new path creates a new tab', () => {
    createNewTab('first', '/tmp/one.md', 'one.md');
    openFileInTab('two', '/tmp/two.md', 'two.md');
    expect(get(tabsList)).toHaveLength(3);
  });

  it('tracks dirty state via savedText', () => {
    const id = createNewTab('original', '/tmp/x.md', 'x.md');
    expect(isTabDirty(get(tabsList).find(t => t.id === id)!)).toBe(false);

    currentFileText.set('edited');
    expect(isTabDirty(get(tabsList).find(t => t.id === id)!)).toBe(true);
    expect(isActiveTabDirty()).toBe(true);

    markTabSaved(id);
    expect(isActiveTabDirty()).toBe(false);
  });

  it('openFileInTab resets savedText on reload', () => {
    const id = createNewTab('original', '/tmp/y.md', 'y.md');
    currentFileText.set('edited');
    openFileInTab('disk version', '/tmp/y.md', 'y.md');
    const tab = get(tabsList).find(t => t.id === id)!;
    expect(tab.text).toBe('disk version');
    expect(isTabDirty(tab)).toBe(false);
  });

  it('close guard can cancel closing a dirty tab', async () => {
    const id = createNewTab('original', '/tmp/z.md', 'z.md');
    currentFileText.set('dirty');
    let guardCalled = false;
    setCloseTabGuard(() => { guardCalled = true; return false; });
    const ok = await closeTab(id);
    expect(ok).toBe(false);
    expect(guardCalled).toBe(true);
    expect(get(tabsList).some(t => t.id === id)).toBe(true);
  });

  it('close guard allows clean tabs through', async () => {
    const id = createNewTab('clean', '/tmp/w.md', 'w.md');
    setCloseTabGuard(() => true);
    const ok = await closeTab(id);
    expect(ok).toBe(true);
    expect(get(tabsList).some(t => t.id === id)).toBe(false);
  });

  it('switchTab restores text/path/name and notifies listeners', () => {
    const idA = createNewTab('A', '/tmp/a.md', 'a.md');
    const idB = createNewTab('B', '/tmp/b.md', 'b.md');
    let notified = 0;
    const unsub = onTabSwitch(() => { notified++; });
    switchTab(idA);
    expect(get(currentFileText)).toBe('A');
    expect(get(currentFilePath)).toBe('/tmp/a.md');
    expect(get(currentFileName)).toBe('a.md');
    expect(notified).toBe(1);
    unsub();
  });

  it('session persistence round-trips tabs and active id', () => {
    createNewTab('A', '/tmp/a.md', 'a.md');
    createNewTab('B', null, 'b.md');
    saveSession();

    // Simulate a fresh state by loading the session back.
    expect(loadSession()).toBe(true);
    expect(get(tabsList).map(t => t.name)).toContain('a.md');
    expect(get(tabsList).map(t => t.name)).toContain('b.md');
  });

  it('migrates legacy artysession key on load', () => {
    localStorage.setItem('artymd.session', JSON.stringify({
      tabs: [{ id: 'legacy-1', name: 'old.md', path: '/tmp/old.md', text: 'old' }],
      activeTabId: 'legacy-1'
    }));
    expect(loadSession()).toBe(true);
    expect(get(tabsList).map(t => t.name)).toContain('old.md');
    expect(localStorage.getItem('feathermd.session')).toBeTruthy();
  });

  it('isAnyTabDirty and getDirtyTabs reflect dirty state across tabs', () => {
    const idA = createNewTab('A', '/tmp/a.md', 'a.md');
    createNewTab('B', '/tmp/b.md', 'b.md');
    expect(isAnyTabDirty()).toBe(false);
    expect(getDirtyTabs()).toHaveLength(0);

    switchTab(idA);
    currentFileText.set('A edited');
    expect(isAnyTabDirty()).toBe(true);
    const dirty = getDirtyTabs();
    expect(dirty).toHaveLength(1);
    expect(dirty[0].name).toBe('a.md');

    markTabSaved(idA);
    expect(isAnyTabDirty()).toBe(false);
  });

  it('close guard can cancel closing a dirty tab via isTabDirty', async () => {
    const id = createNewTab('x', '/tmp/q.md', 'q.md');
    currentFileText.set('edited');
    const guard = setCloseTabGuard((tab) => !isTabDirty(tab));
    const ok = await closeTab(id);
    expect(ok).toBe(false);
    guard();
    markTabSaved(id);
    const ok2 = await closeTab(id);
    expect(ok2).toBe(true);
  });

  it('openFileInTab into initial untitled tab establishes a clean baseline', () => {
    // Starts with 1 untitled empty tab
    expect(get(tabsList)).toHaveLength(1);
    expect(get(tabsList)[0].path).toBeNull();

    openFileInTab('# Hello World\nClean content', '/home/user/doc.md', 'doc.md');

    expect(get(tabsList)).toHaveLength(1);
    const tab = get(tabsList)[0];
    expect(tab.path).toBe('/home/user/doc.md');
    expect(tab.name).toBe('doc.md');
    expect(tab.text).toBe('# Hello World\nClean content');
    expect(tab.savedText).toBe('# Hello World\nClean content');
    expect(isTabDirty(tab)).toBe(false);
    expect(isActiveTabDirty()).toBe(false);
  });

  it('detachTab respects detach guard when dirty and allows cancel', async () => {
    const id = createNewTab('original text', '/tmp/det.md', 'det.md');
    switchTab(id);
    currentFileText.set('dirty text');

    let guardCalled = false;
    setDetachTabGuard((tab) => {
      guardCalled = true;
      return false; // User clicked Cancel
    });

    const ok = await detachTab(id);
    expect(ok).toBe(false);
    expect(guardCalled).toBe(true);
    expect(get(tabsList).some(t => t.id === id)).toBe(true);
  });

  it('detachTab removes original tab when force=true or when clean', async () => {
    const id = createNewTab('clean text', '/tmp/det_clean.md', 'det_clean.md');
    const ok = await detachTab(id);
    expect(ok).toBe(true);
    expect(get(tabsList).some(t => t.id === id)).toBe(false);
  });

  it('detachTab preserves original tab if native IPC fails', async () => {
    const id = createNewTab('text', '/tmp/det_fail.md', 'det_fail.md');
    mockInvokeFail = true;

    const ok = await detachTab(id);
    expect(ok).toBe(false);
    expect(get(tabsList).some(t => t.id === id)).toBe(true);
  });
});
