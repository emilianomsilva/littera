import { describe, it, expect, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import {
  tabsList, activeTabId, currentFileText, currentFilePath, currentFileName,
  createNewTab, switchTab, isTabDirty, isActiveTabDirty
} from '../src/stores/content';
import {
  saveActiveFile, saveTabToPath, saveTabAs, reloadActiveFile,
  autosaveActiveFile, saveAllDirtyTabs, saveTabText
} from '../src/lib/file-actions';

// Mock Tauri plugins
const mockWrittenFiles = new Map<string, string>();
let writeDelayMs = 0;

vi.mock('@tauri-apps/plugin-fs', () => ({
  readTextFile: vi.fn(async (path: string) => {
    if (mockWrittenFiles.has(path)) {
      return mockWrittenFiles.get(path)!;
    }
    throw new Error(`File not found: ${path}`);
  }),
  writeTextFile: vi.fn(async (path: string, text: string) => {
    if (writeDelayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, writeDelayMs));
    }
    mockWrittenFiles.set(path, text);
  })
}));

let mockSaveDialogResult: string | null = null;
let mockSaveDialogResults: string[] = [];
let mockSaveDialogDelayMs = 0;
vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(),
  save: vi.fn(async () => {
    if (mockSaveDialogDelayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, mockSaveDialogDelayMs));
    }
    if (mockSaveDialogResults.length > 0) {
      return mockSaveDialogResults.shift() ?? null;
    }
    return mockSaveDialogResult;
  })
}));

let mockInvokeResult: Record<string, any> = {};
let mockInvokeError: string | null = null;
let mockInvokeDelayMs = 0;
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args: any) => {
    if (mockInvokeDelayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, mockInvokeDelayMs));
    }
    if (mockInvokeError) {
      throw new Error(mockInvokeError);
    }
    if (cmd === 'read_file_raw') {
      return mockInvokeResult[args.path] ?? mockWrittenFiles.get(args.path) ?? 'file-content';
    }
    return null;
  })
}));

describe('file-actions (tab safety and data integrity)', () => {
  beforeEach(() => {
    mockWrittenFiles.clear();
    mockInvokeResult = {};
    mockInvokeError = null;
    mockInvokeDelayMs = 0;
    writeDelayMs = 0;
    mockSaveDialogResult = null;
    mockSaveDialogResults = [];
    mockSaveDialogDelayMs = 0;
    vi.restoreAllMocks();

    // Reset stores
    tabsList.set([]);
    createNewTab();
    currentFileText.set('');
    currentFilePath.set(null);
    currentFileName.set('Untitled.md');
  });

  it('saveActiveFile writes active tab text to its path and marks tab saved', async () => {
    const tabId = createNewTab('Initial content', '/tmp/doc.md', 'doc.md');
    switchTab(tabId);
    currentFileText.set('Modified content');

    expect(isActiveTabDirty()).toBe(true);

    const ok = await saveActiveFile();
    expect(ok).toBe(true);
    expect(mockWrittenFiles.get('/tmp/doc.md')).toBe('Modified content');
    expect(isActiveTabDirty()).toBe(false);
  });

  it('async save is tab-safe: switching tabs while save is pending updates only the target tab', async () => {
    const tab1Id = createNewTab('Tab 1 content', '/tmp/tab1.md', 'tab1.md');
    const tab2Id = createNewTab('Tab 2 content', '/tmp/tab2.md', 'tab2.md');

    // Switch to Tab 1 and edit it
    switchTab(tab1Id);
    currentFileText.set('Tab 1 edited');
    expect(isTabDirty(get(tabsList).find(t => t.id === tab1Id)!)).toBe(true);

    // Switch to Tab 2 and edit it
    switchTab(tab2Id);
    currentFileText.set('Tab 2 edited');
    expect(isTabDirty(get(tabsList).find(t => t.id === tab2Id)!)).toBe(true);

    // Start saving Tab 1 with simulated network/disk delay
    writeDelayMs = 50;
    const savePromise = saveTabToPath(tab1Id, '/tmp/tab1.md', 'Tab 1 edited');

    // User is currently active on Tab 2
    expect(get(activeTabId)).toBe(tab2Id);
    expect(get(currentFilePath)).toBe('/tmp/tab2.md');

    const ok = await savePromise;
    expect(ok).toBe(true);

    // Tab 1 should now be saved and clean
    const tab1After = get(tabsList).find(t => t.id === tab1Id)!;
    expect(tab1After.text).toBe('Tab 1 edited');
    expect(isTabDirty(tab1After)).toBe(false);
    expect(mockWrittenFiles.get('/tmp/tab1.md')).toBe('Tab 1 edited');

    // Tab 2 must remain dirty, active, and with its own path!
    const tab2After = get(tabsList).find(t => t.id === tab2Id)!;
    expect(tab2After.path).toBe('/tmp/tab2.md');
    expect(tab2After.text).toBe('Tab 2 edited');
    expect(isTabDirty(tab2After)).toBe(true);
    expect(get(activeTabId)).toBe(tab2Id);
    expect(get(currentFilePath)).toBe('/tmp/tab2.md');
  });

  it('reloadActiveFile preserves dirty state and content if user cancels confirmation', async () => {
    const tabId = createNewTab('Initial', '/tmp/reload.md', 'reload.md');
    switchTab(tabId);
    currentFileText.set('Unsaved local edits');
    mockInvokeResult['/tmp/reload.md'] = 'Disk content';

    // Mock confirm dialog returning false (user cancelled)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);

    const ok = await reloadActiveFile();
    expect(ok).toBe(false);
    expect(confirmSpy).toHaveBeenCalled();

    // Tab should still have local edits and remain dirty
    const tab = get(tabsList).find(t => t.id === tabId)!;
    expect(tab.text).toBe('Unsaved local edits');
    expect(isTabDirty(tab)).toBe(true);
    expect(isActiveTabDirty()).toBe(true);
  });

  it('reloadActiveFile preserves dirty state and content if native read fails', async () => {
    const tabId = createNewTab('Initial', '/tmp/reload_fail.md', 'reload_fail.md');
    switchTab(tabId);
    currentFileText.set('Important unsaved edits');
    mockInvokeError = 'I/O read error: Permission denied';

    vi.spyOn(window, 'confirm').mockReturnValue(true);

    const ok = await reloadActiveFile();
    expect(ok).toBe(false);

    // Tab must NOT be marked clean and must preserve user text
    const tab = get(tabsList).find(t => t.id === tabId)!;
    expect(tab.text).toBe('Important unsaved edits');
    expect(isTabDirty(tab)).toBe(true);
    expect(isActiveTabDirty()).toBe(true);
  });

  it('reloadActiveFile updates content and marks clean when read succeeds', async () => {
    const tabId = createNewTab('Initial', '/tmp/reload_ok.md', 'reload_ok.md');
    switchTab(tabId);
    currentFileText.set('Local changes');
    mockInvokeResult['/tmp/reload_ok.md'] = 'Updated content from disk';

    vi.spyOn(window, 'confirm').mockReturnValue(true);

    const ok = await reloadActiveFile();
    expect(ok).toBe(true);

    const tab = get(tabsList).find(t => t.id === tabId)!;
    expect(tab.text).toBe('Updated content from disk');
    expect(tab.savedText).toBe('Updated content from disk');
    expect(isTabDirty(tab)).toBe(false);
  });

  it('autosaveActiveFile only saves when active tab is dirty and path-backed', async () => {
    const tabId = createNewTab('Clean text', '/tmp/auto.md', 'auto.md');
    switchTab(tabId);

    // Tab is clean -> autosave returns true without writing
    expect(await autosaveActiveFile()).toBe(true);
    expect(mockWrittenFiles.has('/tmp/auto.md')).toBe(false);

    // Edit tab -> autosave writes
    currentFileText.set('Auto-saved text');
    expect(await autosaveActiveFile()).toBe(true);
    expect(mockWrittenFiles.get('/tmp/auto.md')).toBe('Auto-saved text');
    expect(isActiveTabDirty()).toBe(false);
  });

  it('saveAllDirtyTabs saves path-backed tabs and reports untitled tabs as unsaved', async () => {
    const id1 = createNewTab('Content 1', '/tmp/f1.md', 'f1.md');
    const id2 = createNewTab('Untitled content', null, 'Untitled.md');
    const id3 = createNewTab('Content 3', '/tmp/f3.md', 'f3.md');

    switchTab(id1);
    currentFileText.set('Dirty 1');
    switchTab(id2);
    currentFileText.set('Dirty 2');
    switchTab(id3);
    currentFileText.set('Dirty 3');

    const result = await saveAllDirtyTabs();
    expect(result.saved).toBe(2);
    expect(result.unsavedPaths).toEqual(['Untitled.md']);
    expect(mockWrittenFiles.get('/tmp/f1.md')).toBe('Dirty 1');
    expect(mockWrittenFiles.get('/tmp/f3.md')).toBe('Dirty 3');
  });

  it('async save is revision-safe: newer edits to the same tab during save are preserved and tab remains dirty', async () => {
    const tabId = createNewTab('Original', '/tmp/rev.md', 'rev.md');
    switchTab(tabId);
    currentFileText.set('Snapshot version');

    writeDelayMs = 50;
    const savePromise = saveTabToPath(tabId, '/tmp/rev.md', 'Snapshot version');

    // While save is in flight, user makes more edits to the same tab
    currentFileText.set('Snapshot version + Newer user edits');

    const ok = await savePromise;
    expect(ok).toBe(true);

    // On-disk should have received the snapshot
    expect(mockWrittenFiles.get('/tmp/rev.md')).toBe('Snapshot version');

    // In-memory tab must retain the newer edits and stay dirty!
    const tab = get(tabsList).find(t => t.id === tabId)!;
    expect(tab.text).toBe('Snapshot version + Newer user edits');
    expect(tab.savedText).toBe('Snapshot version');
    expect(isTabDirty(tab)).toBe(true);
  });

  it('saveTabToPath preserves new path if tab was retargeted to a new path while save is in flight', async () => {
    const tabId = createNewTab('Content', '/tmp/old_path.md', 'old_path.md');
    switchTab(tabId);

    writeDelayMs = 50;
    const savePromise = saveTabToPath(tabId, '/tmp/old_path.md', 'Content');

    // User renames/retargets the tab (e.g. Save As completed)
    tabsList.update(list =>
      list.map(t => t.id === tabId ? { ...t, path: '/tmp/new_path.md', name: 'new_path.md' } : t)
    );

    const ok = await savePromise;
    expect(ok).toBe(true);

    // Old path was written
    expect(mockWrittenFiles.get('/tmp/old_path.md')).toBe('Content');

    // Tab must keep its newer path!
    const tab = get(tabsList).find(t => t.id === tabId)!;
    expect(tab.path).toBe('/tmp/new_path.md');
    expect(tab.name).toBe('new_path.md');
  });

  it('reloadActiveFile does not overwrite currently active tab if user switched tabs during read', async () => {
    const tab1Id = createNewTab('Tab 1 original', '/tmp/tab1_reload.md', 'tab1_reload.md');
    const tab2Id = createNewTab('Tab 2 current', '/tmp/tab2_active.md', 'tab2_active.md');

    switchTab(tab1Id);
    mockInvokeResult['/tmp/tab1_reload.md'] = 'Tab 1 reloaded content from disk';

    vi.spyOn(window, 'confirm').mockReturnValue(true);

    // Start reload on Tab 1
    const reloadPromise = reloadActiveFile();

    // User immediately switches to Tab 2
    switchTab(tab2Id);
    expect(get(activeTabId)).toBe(tab2Id);
    expect(get(currentFileText)).toBe('Tab 2 current');

    const ok = await reloadPromise;
    expect(ok).toBe(true);

    // Active tab (Tab 2) must remain untouched!
    expect(get(activeTabId)).toBe(tab2Id);
    expect(get(currentFileText)).toBe('Tab 2 current');
    expect(get(currentFilePath)).toBe('/tmp/tab2_active.md');

    // Tab 1 in tabsList must have the reloaded content
    const tab1 = get(tabsList).find(t => t.id === tab1Id)!;
    expect(tab1.text).toBe('Tab 1 reloaded content from disk');
    expect(tab1.savedText).toBe('Tab 1 reloaded content from disk');
  });

  it('reloadActiveFile aborts if the target tab was retargeted to a new path during read', async () => {
    const tabId = createNewTab('Original text', '/tmp/reload_retarget.md', 'reload_retarget.md');
    switchTab(tabId);

    mockInvokeResult['/tmp/reload_retarget.md'] = 'Disk content';
    mockInvokeDelayMs = 50;

    const reloadPromise = reloadActiveFile();

    // While the read is pending, the tab is retargeted (e.g. Save As completed)
    tabsList.update(list =>
      list.map(t => t.id === tabId ? { ...t, path: '/tmp/reload_new.md', name: 'reload_new.md' } : t)
    );

    const ok = await reloadPromise;
    expect(ok).toBe(false);

    // The newer path/name and text must survive
    const tab = get(tabsList).find(t => t.id === tabId)!;
    expect(tab.path).toBe('/tmp/reload_new.md');
    expect(tab.name).toBe('reload_new.md');
    expect(tab.text).toBe('Original text');
  });

  it('overlapping Save As operations: the last-initiated save wins the path/name', async () => {
    const tabId = createNewTab('Content', '/tmp/old.md', 'old.md');
    switchTab(tabId);

    writeDelayMs = 50;
    mockSaveDialogResults = ['/tmp/a.md', '/tmp/b.md'];

    const p1 = saveTabAs(tabId);
    const p2 = saveTabAs(tabId);

    const [ok1, ok2] = await Promise.all([p1, p2]);
    expect(ok1).toBe(true);
    expect(ok2).toBe(true);

    // Both files were written
    expect(mockWrittenFiles.get('/tmp/a.md')).toBe('Content');
    expect(mockWrittenFiles.get('/tmp/b.md')).toBe('Content');

    // The last-initiated save (b.md) must win the path/name
    const tab = get(tabsList).find(t => t.id === tabId)!;
    expect(tab.path).toBe('/tmp/b.md');
    expect(tab.name).toBe('b.md');
    expect(tab.savedText).toBe('Content');
    expect(isTabDirty(tab)).toBe(false);
  });
});
