import { openFileInTab, currentFilePath, currentFileName, currentFileText, markTabSaved, isActiveTabDirty, isTabDirty, activeTabId, tabsList, getDirtyTabs, syncActiveTabStores, type TabItem } from '../stores/content';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { invoke } from '@tauri-apps/api/core';
import { get } from 'svelte/store';

// Per-tab save sequence numbers. When two saves for the same tab overlap, the
// one initiated last wins the path/name update; older completions only record
// the snapshot that actually reached disk.
const saveSequences = new Map<string, number>();

function beginSave(tabId: string): number {
  const seq = (saveSequences.get(tabId) ?? 0) + 1;
  saveSequences.set(tabId, seq);
  return seq;
}

function isLatestSave(tabId: string, seq: number): boolean {
  return saveSequences.get(tabId) === seq;
}

export async function openFileByPath(filePath: string): Promise<boolean> {
  try {
    const content = await invoke<string>('read_file_raw', { path: filePath });
    const name = filePath.split(/[/\\]/).pop() || 'document.md';
    openFileInTab(content, filePath, name);
    return true;
  } catch (err) {
    console.error('Failed to open file:', err);
    alert('Error opening file: ' + err);
    return false;
  }
}

export async function openFile(): Promise<boolean> {
  try {
    const selected = await open({
      multiple: false,
      filters: [{
        name: 'Markdown',
        extensions: ['md', 'markdown', 'mdown', 'mkd', 'mdwn', 'txt']
      }]
    });

    if (selected && typeof selected === 'string') {
      return openFileByPath(selected);
    }
  } catch (err) {
    console.error('Failed to open file:', err);
    alert('Error opening file: ' + err);
  }
  return false;
}

export const handleOpen = openFile;

export async function saveActiveFile(): Promise<boolean> {
  const activeId = get(activeTabId);
  const tab = get(tabsList).find(t => t.id === activeId);
  if (!tab) return false;

  if (tab.path) {
    return saveTabToPath(tab.id, tab.path, tab.text);
  }
  return saveTabAs(tab.id);
}

export async function saveActiveFileAs(): Promise<boolean> {
  const activeId = get(activeTabId);
  return saveTabAs(activeId);
}

export async function saveTabToPath(tabId: string, path: string, text: string): Promise<boolean> {
  const seq = beginSave(tabId);
  try {
    await writeTextFile(path, text);
    const name = path.split(/[/\\]/).pop() || 'document.md';
    let applied = false;
    tabsList.update(list =>
      list.map(t => {
        if (t.id !== tabId) return t;
        // Preserve the newer path/name if a newer save was initiated for this
        // tab (e.g. Save As) or the tab was retargeted while the write was
        // pending. Only the snapshot that reached disk is recorded.
        if (!isLatestSave(tabId, seq) || (t.path && t.path !== path)) {
          return { ...t, savedText: text };
        }
        applied = true;
        return { ...t, path, name, savedText: text };
      })
    );
    if (applied && get(activeTabId) === tabId) {
      currentFilePath.set(path);
      currentFileName.set(name);
    }
    return true;
  } catch (err) {
    console.error('Failed to save file:', err);
    alert('Error saving file: ' + err);
    return false;
  }
}

export async function reloadActiveFile(): Promise<boolean> {
  const activeId = get(activeTabId);
  const tab = get(tabsList).find(t => t.id === activeId);
  if (!tab || !tab.path) return false;
  const targetTabId = tab.id;
  const targetPath = tab.path;

  if (isTabDirty(tab)) {
    const ok = confirm('Discard unsaved changes and reload from disk?');
    if (!ok) return false;
  }

  try {
    const content = await invoke<string>('read_file_raw', { path: targetPath });
    const currentTab = get(tabsList).find(t => t.id === targetTabId);
    if (!currentTab) return false;
    // If the tab was retargeted to another path while the read was pending
    // (e.g. Save As completed), do not overwrite the newer path/name.
    if (currentTab.path !== targetPath) return false;

    const name = targetPath.split(/[/\\]/).pop() || 'document.md';
    tabsList.update(list =>
      list.map(t => t.id === targetTabId ? { ...t, text: content, savedText: content, path: targetPath, name } : t)
    );

    // Only update active store values if targetTab is still active
    if (get(activeTabId) === targetTabId) {
      syncActiveTabStores(content, targetPath, name);
    }
    return true;
  } catch (err) {
    console.error('Failed to reload file:', err);
    alert('Error reloading file: ' + err);
    return false;
  }
}

export async function autosaveActiveFile(): Promise<boolean> {
  const tab = getActiveTab();
  if (!tab || !tab.path) return false;
  if (!isTabDirty(tab)) return true;
  return saveTabToPath(tab.id, tab.path, tab.text);
}

export async function saveTabText(tabId: string, text: string, path: string | null): Promise<boolean> {
  if (path) {
    return saveTabToPath(tabId, path, text);
  }
  return saveTabAs(tabId);
}

export async function saveTabAs(tabId: string): Promise<boolean> {
  const tab = get(tabsList).find(t => t.id === tabId);
  if (!tab) return false;
  const textToSave = tab.text;
  const seq = beginSave(tabId);
  try {
    const selected = await save({
      defaultPath: tab.name,
      filters: [{
        name: 'Markdown',
        extensions: ['md', 'markdown', 'txt']
      }]
    });
    if (selected && typeof selected === 'string') {
      await writeTextFile(selected, textToSave);
      const name = selected.split(/[/\\]/).pop() || 'document.md';
      let applied = false;
      tabsList.update(list =>
        list.map(t => {
          if (t.id !== tabId) return t;
          // If a newer save was initiated for this tab while the dialog/write
          // was pending, preserve the newer path/name.
          if (!isLatestSave(tabId, seq)) {
            return { ...t, savedText: textToSave };
          }
          applied = true;
          return { ...t, path: selected, name, savedText: textToSave };
        })
      );
      if (applied && get(activeTabId) === tabId) {
        currentFilePath.set(selected);
        currentFileName.set(name);
      }
      return true;
    }
  } catch (err) {
    console.error('Failed to save file:', err);
    alert('Error saving file: ' + err);
  }
  return false;
}

export function getActiveTab(): TabItem | undefined {
  const activeId = get(activeTabId);
  return get(tabsList).find(t => t.id === activeId);
}

// Save every dirty tab. Tabs without a path are skipped (they cannot be
// saved silently) and reported back so the caller can decide what to do.
export async function saveAllDirtyTabs(): Promise<{ saved: number; unsavedPaths: string[] }> {
  const dirty = getDirtyTabs();
  let saved = 0;
  const unsavedPaths: string[] = [];
  for (const tab of dirty) {
    if (!tab.path) {
      unsavedPaths.push(tab.name);
      continue;
    }
    const tabId = tab.id;
    const path = tab.path;
    const text = tab.text;
    try {
      await writeTextFile(path, text);
      tabsList.update(list =>
        list.map(t => t.id === tabId ? { ...t, savedText: text } : t)
      );
      saved++;
    } catch (err) {
      console.error('Failed to save file on quit:', err);
      unsavedPaths.push(tab.name);
    }
  }
  return { saved, unsavedPaths };
}
