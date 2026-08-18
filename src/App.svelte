<script lang="ts">
  import Header from './components/Header.svelte';
  import TabBar from './components/TabBar.svelte';
  import Sidebar from './components/Sidebar.svelte';
  import ViewerContainer from './components/ViewerContainer.svelte';
  import DefaultAppPrompt from './components/DefaultAppPrompt.svelte';
  import { theme } from './stores/config';
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { openFileByPath, saveAllDirtyTabs } from './lib/file-actions';
  import { loadSession, currentFileName, currentFileText, openFileInTab, createNewTab, isAnyTabDirty } from './stores/content';
  import { locale, t } from './lib/i18n';

  let showDefaultPrompt = $state(false);

  // App-close guard: when the window close is requested, ask before quitting
  // if any tab has unsaved changes.
  let allowClose = false;
  let showClosePrompt = $state(false);

  async function handleCloseRequested() {
    if (allowClose) return;
    if (isAnyTabDirty()) {
      showClosePrompt = true;
    } else {
      allowClose = true;
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await getCurrentWindow().destroy();
    }
  }

  async function confirmQuitSave() {
    showClosePrompt = false;
    const { saved, unsavedPaths } = await saveAllDirtyTabs();
    void saved;
    if (unsavedPaths.length > 0) {
      // Untitled tabs cannot be saved silently; keep the window open and let
      // the user close them individually (each prompts Save As).
      alert(t('unsavedChangesMessage', $locale) + '\n' + unsavedPaths.join('\n'));
      return;
    }
    allowClose = true;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().destroy();
  }

  async function confirmQuitDiscard() {
    showClosePrompt = false;
    allowClose = true;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().destroy();
  }

  function confirmQuitCancel() {
    showClosePrompt = false;
  }

  onMount(() => {
    if ($theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }

    const handleWheelGlobal = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
      }
    };

    const handleTouchMoveGlobal = (e: TouchEvent) => {
      if (e.touches.length > 1) {
        e.preventDefault();
      }
    };

    window.addEventListener('wheel', handleWheelGlobal, { passive: false });
    window.addEventListener('touchmove', handleTouchMoveGlobal, { passive: false });

    let unlistenClose: (() => void) | null = null;
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
      getCurrentWindow().onCloseRequested(async (event) => {
        event.preventDefault();
        await handleCloseRequested();
      }).then(fn => {
        unlistenClose = fn;
      });
    });

    const dismissed = localStorage.getItem('defaultPromptDismissed');
    if (dismissed !== 'true') {
      showDefaultPrompt = true;
    }

    const urlParams = new URLSearchParams(window.location.search);
    const isDetached = urlParams.get('detached') === 'true';

    if (isDetached) {
      const detachedPath = urlParams.get('path');
      const detachedName = urlParams.get('name') || 'Untitled.md';
      const detachedText = urlParams.get('text') || '';

      if (detachedPath) {
        openFileByPath(detachedPath);
      } else {
        currentFileName.set(detachedName);
        currentFileText.set(detachedText);
      }
    } else {
      // Check for pending files passed via command-line / file association BEFORE
      // restoring the session, so they take priority on the very first launch.
      invoke<string[]>('get_pending_files').then(async files => {
        if (files.length > 0) {
          for (const filePath of files) {
            const ok = await openFileByPath(filePath);
            if (!ok) {
              console.error('Failed to load file from command-line arg:', filePath);
            }
          }
        } else {
          // No pending files — restore the previous session instead.
          loadSession();
        }
      }).catch(err => {
        console.error('Failed to get pending files:', err);
        // Fall back to session restore if the invoke fails.
        loadSession();
      });
    }

    let unlisten: (() => void) | null = null;
    let unlistenAttach: (() => void) | null = null;

    listen<string[]>('open-files', async event => {
      const files = event.payload;
      for (const filePath of files) {
        const ok = await openFileByPath(filePath);
        if (!ok) {
          console.error('Failed to load file from single-instance event:', filePath);
        }
      }
    }).then(fn => {
      unlisten = fn;
    });

    listen<{ path: string | null; name: string; text: string }>('attach-tab', async event => {
      if (!isDetached) {
        const { path, name, text } = event.payload;
        if (path) {
          openFileInTab(text, path, name);
        } else {
          createNewTab(text, null, name);
        }
        try {
          const { getCurrentWindow } = await import('@tauri-apps/api/window');
          const win = getCurrentWindow();
          await win.setFocus();
        } catch (err) {
          console.error('Failed to focus window after reattach:', err);
        }
      }
    }).then(fn => {
      unlistenAttach = fn;
    });

    return () => {
      window.removeEventListener('wheel', handleWheelGlobal);
      window.removeEventListener('touchmove', handleTouchMoveGlobal);
      if (unlisten) {
        unlisten();
      }
      if (unlistenAttach) {
        unlistenAttach();
      }
      if (unlistenClose) {
        unlistenClose();
      }
    };
  });

  function onDefaultPromptDismiss() {
    showDefaultPrompt = false;
  }
</script>

<div class="app-layout">
  <Header />
  <TabBar />

  <div class="main-content">
    <Sidebar />
    <main class="content-viewport">
      <ViewerContainer />
    </main>
  </div>

  <DefaultAppPrompt visible={showDefaultPrompt} onDismiss={onDefaultPromptDismiss} />

  {#if showClosePrompt}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div class="quit-overlay" role="dialog" aria-modal="true" aria-labelledby="quit-dialog-title" onclick={confirmQuitCancel} onkeydown={(e) => { if (e.key === 'Escape') confirmQuitCancel(); }}>
      <div class="quit-dialog glass" onclick={(e) => e.stopPropagation()} onkeydown={(e) => { if (e.key === 'Escape') confirmQuitCancel(); }}>
        <div class="quit-header">
          <h3 id="quit-dialog-title">{t('unsavedChangesTitle', $locale)}</h3>
          <button class="quit-close" onclick={confirmQuitCancel}>&times;</button>
        </div>
        <p class="quit-message">{t('unsavedChangesMessage', $locale)}</p>
        <div class="quit-actions">
          <button class="quit-btn quit-primary" onclick={confirmQuitSave}>{t('unsavedChangesSave', $locale)}</button>
          <button class="quit-btn quit-secondary" onclick={confirmQuitDiscard}>{t('unsavedChangesDiscard', $locale)}</button>
          <button class="quit-btn quit-ghost" onclick={confirmQuitCancel}>{t('unsavedChangesCancel', $locale)}</button>
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .app-layout {
    display: flex;
    flex-direction: column;
    height: 100vh;
    width: 100vw;
    overflow: hidden;
    background-color: var(--bg-primary);
    transition: background-color var(--transition-normal);
  }

  .main-content {
    display: flex;
    flex-direction: row;
    height: calc(100vh - var(--header-height) - var(--tabbar-height));
    width: 100%;
    overflow: hidden;
  }

  .content-viewport {
    flex-grow: 1;
    height: 100%;
    overflow: hidden;
    position: relative;
  }

  .quit-overlay {
    position: fixed;
    top: 0; left: 0;
    width: 100vw;
    height: 100vh;
    background: rgba(0, 0, 0, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 3000;
    animation: quitFadeIn 0.15s ease-out;
  }

  .quit-dialog {
    border: 1px solid var(--border-color);
    border-radius: 12px;
    padding: 1.5rem;
    width: 420px;
    max-width: 90%;
    box-shadow: var(--shadow-lg);
    animation: quitSlideIn 0.2s cubic-bezier(0.1, 0.8, 0.2, 1);
  }

  .quit-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 1rem;
  }

  .quit-header h3 {
    margin: 0;
    font-size: 1.1rem;
    color: var(--text-primary);
  }

  .quit-close {
    background: transparent;
    border: none;
    font-size: 1.4rem;
    line-height: 1;
    color: var(--text-muted);
    cursor: pointer;
    padding: 0;
  }

  .quit-close:hover {
    color: var(--text-primary);
  }

  .quit-message {
    margin: 0 0 1.5rem;
    font-size: 0.9rem;
    color: var(--text-secondary);
    line-height: 1.5;
  }

  .quit-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    justify-content: flex-end;
  }

  .quit-btn {
    padding: 0.5rem 1.25rem;
    border-radius: 8px;
    font-size: 0.85rem;
    font-weight: 500;
    cursor: pointer;
    border: 1px solid var(--border-color);
    outline: none;
    transition: all var(--transition-fast);
    font-family: var(--font-sans);
  }

  .quit-primary {
    background: var(--accent-primary);
    color: white;
    border-color: var(--accent-primary);
  }

  .quit-primary:hover {
    background: var(--accent-hover);
  }

  .quit-secondary {
    background: transparent;
    color: var(--text-secondary);
  }

  .quit-secondary:hover {
    color: var(--text-primary);
    background: var(--bg-tertiary);
  }

  .quit-ghost {
    background: transparent;
    border-color: transparent;
    color: var(--text-muted);
    font-size: 0.8rem;
  }

  .quit-ghost:hover {
    color: var(--text-secondary);
  }

  @keyframes quitFadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  @keyframes quitSlideIn {
    from { transform: translateY(15px); opacity: 0; }
    to { transform: translateY(0); opacity: 1; }
  }</style>
