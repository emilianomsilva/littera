import { writable, derived, get } from 'svelte/store';
import { invoke } from '@tauri-apps/api/core';

export interface TabItem {
  id: string;
  name: string;
  path: string | null;
  text: string;
  savedText: string;
}

const generateId = () => Math.random().toString(36).substr(2, 9);

const initialTabId = generateId();
const defaultTab: TabItem = {
  id: initialTabId,
  name: 'Untitled.md',
  path: null,
  text: '',
  savedText: ''
};

export const tabsList = writable<TabItem[]>([defaultTab]);
export const activeTabId = writable<string>(initialTabId);

// Tab switch callbacks for cleanup (e.g., Mermaid)
const tabSwitchCallbacks: Array<() => void> = [];

export function onTabSwitch(callback: () => void) {
  tabSwitchCallbacks.push(callback);
  return () => {
    const idx = tabSwitchCallbacks.indexOf(callback);
    if (idx > -1) tabSwitchCallbacks.splice(idx, 1);
  };
}

export function notifyTabSwitch() {
  tabSwitchCallbacks.forEach(cb => cb());
}

export const currentFileText = writable<string>('');
export const currentFilePath = writable<string | null>(null);
export const currentFileName = writable<string>('Untitled.md');

let isSyncingStore = false;

export function syncActiveTabStores(content: string, path: string | null, name: string) {
  isSyncingStore = true;
  currentFileText.set(content);
  currentFilePath.set(path);
  currentFileName.set(name);
  isSyncingStore = false;
  notifyTabSwitch();
}

function updateActiveTabField<K extends keyof TabItem>(key: K, value: TabItem[K]) {
  if (isSyncingStore) return;
  const activeId = get(activeTabId);
  tabsList.update(list =>
    list.map(tab => tab.id === activeId ? { ...tab, [key]: value } : tab)
  );
}

currentFileText.subscribe(val => updateActiveTabField('text', val));
currentFilePath.subscribe(val => updateActiveTabField('path', val));
currentFileName.subscribe(val => updateActiveTabField('name', val));

export function isTabDirty(tab: TabItem): boolean {
  return tab.text !== tab.savedText;
}

export function isActiveTabDirty(): boolean {
  const activeId = get(activeTabId);
  const tab = get(tabsList).find(t => t.id === activeId);
  return tab ? isTabDirty(tab) : false;
}

export function isAnyTabDirty(): boolean {
  return get(tabsList).some(t => isTabDirty(t));
}

export function getDirtyTabs(): TabItem[] {
  return get(tabsList).filter(t => isTabDirty(t));
}

export function markTabSaved(tabId: string) {
  tabsList.update(list =>
    list.map(tab => tab.id === tabId ? { ...tab, savedText: tab.text } : tab)
  );
}

// Close guard: components can register a hook that runs before a tab is
// closed. Returning false cancels the close (e.g. to prompt for unsaved
// changes). The guard receives the tab being closed.
let closeGuard: ((tab: TabItem) => Promise<boolean> | boolean) | null = null;
let detachGuard: ((tab: TabItem) => Promise<boolean> | boolean) | null = null;

export function setCloseTabGuard(guard: (tab: TabItem) => Promise<boolean> | boolean): () => void {
  closeGuard = guard;
  return () => {
    if (closeGuard === guard) closeGuard = null;
  };
}

export function setDetachTabGuard(guard: (tab: TabItem) => Promise<boolean> | boolean): () => void {
  detachGuard = guard;
  return () => {
    if (detachGuard === guard) detachGuard = null;
  };
}

export function switchTab(tabId: string) {
  const list = get(tabsList);
  const targetTab = list.find(t => t.id === tabId);
  if (targetTab) {
    isSyncingStore = true;
    activeTabId.set(tabId);
    currentFileText.set(targetTab.text);
    currentFilePath.set(targetTab.path);
    currentFileName.set(targetTab.name);
    isSyncingStore = false;
    notifyTabSwitch();
  }
}

export function createNewTab(initialText = '', initialPath: string | null = null, initialName = 'Untitled.md'): string {
  const newId = generateId();
  const newTab: TabItem = {
    id: newId,
    name: initialName,
    path: initialPath,
    text: initialText,
    savedText: initialText
  };
  tabsList.update(list => [...list, newTab]);
  switchTab(newId);
  return newId;
}

export function openFileInTab(contents: string, path: string, name: string) {
  const list = get(tabsList);
  const existingTab = list.find(t => t.path === path);
  if (existingTab) {
    const activeId = get(activeTabId);
    // Refresh the tab's cached text so disk reloads are reflected.
    tabsList.update(tabs =>
      tabs.map(t => t.id === existingTab.id ? { ...t, text: contents, savedText: contents } : t)
    );
    if (existingTab.id === activeId) {
      // Active tab: update the visible content directly. Guard with
      // isSyncingStore so the currentFileText subscriber doesn't
      // redundantly re-write tabsList (already updated above).
      isSyncingStore = true;
      currentFileText.set(contents);
      isSyncingStore = false;
      // Re-attach the file watcher + restore scroll + reset mermaid.
      notifyTabSwitch();
    } else {
      // Inactive tab: switch to it (loads the freshly-updated cached text).
      switchTab(existingTab.id);
    }
    return;
  }

  const textVal = get(currentFileText);
  const pathVal = get(currentFilePath);

  const shouldCreateNew = textVal !== '' || pathVal !== null;
  if (shouldCreateNew) {
    createNewTab(contents, path, name);
  } else {
    const activeId = get(activeTabId);
    tabsList.update(list =>
      list.map(t => t.id === activeId ? { ...t, path, name, text: contents, savedText: contents } : t)
    );
    isSyncingStore = true;
    currentFilePath.set(path);
    currentFileName.set(name);
    currentFileText.set(contents);
    isSyncingStore = false;
    // Start the file watcher for the newly opened file. Without this,
    // the watcher only starts on tab switches, so the first file opened
    // into the default Untitled tab would never be watched.
    notifyTabSwitch();
  }
}

export async function closeTab(tabId: string): Promise<boolean> {
  const list = get(tabsList);
  const targetTab = list.find(t => t.id === tabId);
  if (targetTab && closeGuard) {
    const ok = await closeGuard(targetTab);
    if (!ok) return false;
  }
  const remaining = list.filter(t => t.id !== tabId);
  if (remaining.length === 0) {
    const newId = generateId();
    const newTab: TabItem = {
      id: newId,
      name: 'Untitled.md',
      path: null,
      text: '',
      savedText: ''
    };
    tabsList.set([newTab]);
    switchTab(newId);
  } else {
    tabsList.set(remaining);
    const activeId = get(activeTabId);
    if (activeId === tabId) {
      switchTab(remaining[0].id);
    }
  }
  return true;
}

export async function detachTab(tabId: string, force = false, textOverride?: string): Promise<boolean> {
  const list = get(tabsList);
  const targetTab = list.find(t => t.id === tabId);
  if (!targetTab) return false;

  if (!force && detachGuard && isTabDirty(targetTab)) {
    const ok = await detachGuard(targetTab);
    if (!ok) return false;
  }

  const textToDetach = textOverride !== undefined ? textOverride : targetTab.text;

  try {
    await invoke('detach_tab', {
      path: targetTab.path,
      name: targetTab.name,
      text: textToDetach
    });
    // Remove original tab after window creation succeeds
    const remaining = get(tabsList).filter(t => t.id !== tabId);
    if (remaining.length === 0) {
      const newId = generateId();
      const newTab: TabItem = {
        id: newId,
        name: 'Untitled.md',
        path: null,
        text: '',
        savedText: ''
      };
      tabsList.set([newTab]);
      switchTab(newId);
    } else {
      tabsList.set(remaining);
      const activeId = get(activeTabId);
      if (activeId === tabId) {
        switchTab(remaining[0].id);
      }
    }
    return true;
  } catch (err) {
    console.error('Failed to detach tab:', err);
    return false;
  }
}

export async function reattachTab(tabId: string) {
  const list = get(tabsList);
  const targetTab = list.find(t => t.id === tabId);
  if (!targetTab) return;

  try {
    const { emit } = await import('@tauri-apps/api/event');
    const { getCurrentWindow } = await import('@tauri-apps/api/window');

    await emit('attach-tab', {
      path: targetTab.path,
      name: targetTab.name,
      text: targetTab.text
    });
    const currentWin = getCurrentWindow();
    await currentWin.close();
  } catch (err) {
    console.error('Failed to reattach tab:', err);
  }
}

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

export const toc = derived(currentFileText, ($text) => {
  const items: TocItem[] = [];
  const lines = $text.split('\n');
  let codeBlock = false;

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      codeBlock = !codeBlock;
      continue;
    }
    if (codeBlock) continue;

    const match = line.match(/^(#{1,6})\s+(.+)$/);
    if (match) {
      const level = match[1].length;
      const text = match[2].trim();
      const id = text
        .toLowerCase()
        .replace(/[^\w\s-]/g, '')
        .replace(/\s+/g, '-');
      items.push({ id, text, level });
    }
  }
  return items;
});

// ==========================================================
// Session persistence: remember open tabs across launches
// ==========================================================
const SESSION_KEY = 'feathermd.session';
const LEGACY_SESSION_KEY = 'artymd.session';

interface PersistedTab {
  id: string;
  name: string;
  path: string | null;
  text: string;
}

interface PersistedSession {
  tabs: PersistedTab[];
  activeTabId: string;
}

export function saveSession(): void {
  try {
    const session: PersistedSession = {
      tabs: get(tabsList).map(t => ({ id: t.id, name: t.name, path: t.path, text: t.text })),
      activeTabId: get(activeTabId)
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch (err) {
    console.warn('Failed to save session:', err);
  }
}

export function loadSession(): boolean {
  try {
    let raw = localStorage.getItem(SESSION_KEY);
    if (!raw) {
      // Migrate the pre-rename session key so existing users keep their tabs.
      raw = localStorage.getItem(LEGACY_SESSION_KEY);
      if (raw) {
        localStorage.setItem(SESSION_KEY, raw);
        localStorage.removeItem(LEGACY_SESSION_KEY);
      }
    }
    if (!raw) return false;
    const session = JSON.parse(raw) as PersistedSession;
    if (!session.tabs || session.tabs.length === 0) return false;

    tabsList.set(session.tabs.map(t => ({ ...t, savedText: t.text })));
    const active = session.tabs.find(t => t.id === session.activeTabId) ? session.activeTabId : session.tabs[0].id;
    switchTab(active);
    return true;
  } catch (err) {
    console.warn('Failed to load session:', err);
    return false;
  }
}

// Persist on tab/active changes (debounced to avoid thrashing localStorage).
let sessionSaveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSessionSave() {
  if (sessionSaveTimer) clearTimeout(sessionSaveTimer);
  sessionSaveTimer = setTimeout(saveSession, 500);
}
tabsList.subscribe(() => scheduleSessionSave());
activeTabId.subscribe(() => scheduleSessionSave());
