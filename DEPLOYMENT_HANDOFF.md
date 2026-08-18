# FeatherMD Deployment Handoff

**Status:** In release preparation — P0 items 1 and 2 resolved; remaining
blockers are CI verification, tagged release artifacts, Winget checksum, and
manual smoke testing.

**Purpose:** This document is the implementation handoff for making the
FeatherMD refactor safe to build, publish, install, upgrade, and use. The app
name is **FeatherMD**. Do not restore the old ArtyMD product name in user-facing
metadata or documentation. Old ArtyMD identifiers may remain only where they
are required for migration or upgrade compatibility.

**Last reviewed:** 2026-08-17

## Current State

The refactor covering the CodeMirror editor, multi-tab editing, save/autosave,
split view, file watching, Mermaid caching, packaging, and release automation
is present and locally testable, but release readiness is not established.

At the time of this handoff:

- The GitHub repository is canonical at
  `feather-md` (`https://github.com/emilianomsilva/feather-md`). The git remote is
  `git@github.com:emilianomsilva/feather-md.git`. All documentation, installer
  scripts, Cargo metadata, and Winget manifests point at the canonical
  `feather-md` repository.
- Version `0.1.0` is declared consistently across `package.json`,
  `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, and the Winget manifests.
  The release workflow triggers on tags like `v0.1.0`.
- The complete refactor (`EditorPane.svelte`, `slideshows.ts`, `tests/`,
  `vitest.config.ts`, `install.ps1`, and this handoff document) is now tracked
  in git. A clean clone contains all intended files.
- The app icon has been regenerated as a feather mark: `public/favicon.svg`
  (48px) and all `src-tauri/icons/` assets (including new `64x64.png`,
  `android/`, and `ios/` sets) were generated from the master SVG via
  `npx tauri icon`.
- The Winget manifest still contains `InstallerSha256: PENDING`.
- `install.ps1` mirrors `install.sh`'s Windows behavior (latest `.msi` via the
  GitHub Releases API, msiexec install, `-PurgeData`). It has not been executed
  on a real Windows host.

## Implementation Review

The following items are implemented or partially implemented. The coverage
description is intentionally limited to what the current tests exercise:

- **Clean baseline on file open:** Initial file opening sets `text` and `savedText`
  together in `src/stores/content.ts`, preventing false dirty states.
- **Revision-safe and path-safe saves:** `saveTabToPath` and `saveTabAs` now
  use per-tab save sequence numbers (`beginSave`/`isLatestSave` in
  `src/lib/file-actions.ts:7-20`). A save initiated later always wins the
  path/name update; an older completion only records the snapshot that reached
  disk. `saveTabToPath` also preserves a non-null replacement path set while
  the write was pending. Tests cover same-tab edits, direct `tabsList` path
  retargeting, and two overlapping Save As operations where the last-initiated
  save wins.
- **Dirty-tab continuation wiring:** `setDetachTabGuard`, `pendingTabAction`,
  and `detachTab(..., true, textOverride)` connect Save/Discard/Cancel. Store-
  level tests cover cancel, clean/forced detach, and native failure.
- **Reload failure and target-tab safety:** `reloadActiveFile` captures the target
  tab ID/path, reads before updating state, updates that tab directly, and only
  synchronizes active stores if the target remains active. It also aborts when
  the target tab's path no longer matches the captured path after the read, so a
  concurrent Save As/path retarget cannot be overwritten. Tests cover cancel,
  native read failure, successful reload, switching to another tab during the
  read, and path retargeting during the read.
- **File-watcher lifecycle guards:** `startFileWatcher` and `stopFileWatcher`
  use `watcherGeneration` to invalidate stale callbacks and dispose superseded
  handles. Tests cover basic replacement, concurrent starts, a delayed
  `watch()` resolution that is superseded by a newer start, and stale callbacks
  from an older generation being ignored. Real filesystem events remain
  unverified.
- **Mermaid theme refresh:** the cache key includes `${themeKey}:${rawText}`,
  and `ViewerContainer` removes `data-processed` on theme change before
  scheduling a forced rerender. `tests/mermaid.test.ts` directly tests renderer
  cache keys and manually removes `data-processed`; it does not mount the
  component or test a real theme transition.
- **Filesystem command/write hardening:** `write_file_raw` is absent from the
  Rust command handler and the explicit write scope has no `/**`. The explicit
  read, read-dir, and watch scopes still contain `/**`; native permissions and
  path escape behavior are not tested locally. Windows/macOS workflow jobs do
  run Rust tests, but those jobs have not run in this workspace.

## Verification Snapshot

Executed against the current working tree on 2026-08-16:

- `npm test`: passed, 6 test files and 47 / 47 unit tests passing. Vitest emits
  jsdom's expected `Window's alert() method` not-implemented warning.
- `npm run check`: passed, 0 Svelte/TypeScript diagnostics and 0 warnings.
- `cargo fmt --check --manifest-path src-tauri/Cargo.toml`: passed.
- `cargo test --manifest-path src-tauri/Cargo.toml`: passed, 7 / 7 unit tests passing.
- `npm run build`: passed. Vite reports an approximately 1.84 MB main JS chunk,
  ineffective dynamic-import warnings, and the configured large-chunk warning.

Not established by these commands:

- A clean committed checkout containing all intended files.
- Windows/macOS CI execution or native Tauri bundle builds.
- Published repository/release URLs, artifact names, MSI checksum, or Winget
  validation.
- Native file permissions, file associations, watcher events, detach windows,
  WebKit printing, or install/upgrade behavior.

## P0 Release Blockers

### 1. Establish one canonical release identity — resolved

The GitHub repository was renamed from `arty-md` to `feather-md` on 2026-08-17.
The old URL redirects. The git remote is `git@github.com:emilianomsilva/feather-md.git`.

All of the following now point at the canonical `feather-md` repository and
resolve:

- `git remote -v`
- `README.md`
- `install.sh`
- `install.ps1`
- `.github/workflows/release.yml`
- `src-tauri/Cargo.toml` repository metadata
- `winget/artyfex.FeatherMD*.yaml`

The following must agree before tagging:

- GitHub repository URL
- GitHub Releases URL
- raw installer URL
- Winget package URL
- Tauri package repository metadata
- package and application display name: `FeatherMD`
- package identifier: `com.feathermd.app`
- executable and installer names generated by the actual Tauri build

Bump the version consistently in `package.json`, `src-tauri/Cargo.toml`,
`src-tauri/tauri.conf.json`, and lock/package metadata as required. Create the
release tag only after the version is committed and CI passes.

### 2. Make the complete refactor reproducible — resolved

Every intended source and test file is now committed. A clean clone followed by
`npm ci` contains the editor, slideshow extraction, Vitest configuration, and
all tests. Verified with:

```bash
git status --short
git ls-files src/components/EditorPane.svelte src/lib/slideshows.ts vitest.config.ts 'tests/*'
```

Do not rely on files that exist only in the local working tree.

### 3. Verify the initial dirty-tab baseline

The current implementation sets the default tab's `savedText` when the first
file is opened. Keep this behavior and protect it with regression coverage.

Implementation requirements:

- Opening a file into an empty/default tab must set `text` and `savedText` to
  the same contents.
- Opening a file into a new tab must preserve the same clean baseline.
- Reloading a file after a successful read must set both fields to the loaded
  contents.
- A clean file must not trigger an unsaved-changes prompt on close, reload, or
  application exit.
- A user edit must make only that tab dirty.

The existing regression test in `tests/content.test.ts` must remain green for
the first-file path.

### 4. Save path/name identity protection — implemented

The save helpers capture the target tab, path, and text before their
asynchronous operation. Per-tab save sequence numbers (`beginSave` /
`isLatestSave` in `src/lib/file-actions.ts:7-20`) make the last-initiated save
win the path/name update; older completions only record the snapshot that
reached disk. `saveTabToPath` also preserves a non-null replacement path set
while the write was pending.

Implementation requirements (all satisfied in the current source):

- Capture the target tab ID, path, and text before starting an asynchronous
  write.
- Save the captured text to the captured path.
- Mark only the captured tab saved after a successful write.
- Do not change the active tab's path/name because another tab became active.
- `Save As`, autosave, close-tab save, and save-all-on-quit use the same
  tab-safe behavior.
- If the target tab is closed or changed while the write is pending, do not
  silently mark a different tab saved.
- If the target tab receives newer edits while the write is pending, preserve
  those edits in `tab.text` and keep the tab dirty. The completed write sets
  `savedText` to the snapshot that actually reached disk without replacing
  newer in-memory text.
- A pending write does not restore an old path or name after Save As or another
  path change completes.

Tests in `tests/file-actions.test.ts` cover same-tab revision safety, direct
path retargeting, and two overlapping Save As operations where the
last-initiated save wins. Remaining verification: a real native dialog/write
timing test on each OS.

### 5. Verify dirty-tab detach continuation

`detachTab` and `ViewerContainer.svelte` now contain a pending detach action and
forced continuation path. Save and Discard call `detachTab(..., true, text)` and
the original tab is removed only after native window creation succeeds. The
remaining work is integration coverage and an explicit product decision for
Discard on untitled tabs.

Implementation requirements:

- Store the pending operation as a detach request, including the tab ID and a
  text/path snapshot.
- Cancel must leave the original tab and no detached window unchanged.
- Save must persist the current text, then create the detached window and remove
  the original tab only after window creation succeeds.
- Discard must have explicit semantics. Prefer detaching the last saved content
  for a path-backed tab, or clearly state and test another behavior. Never
  silently lose the only copy of unsaved text.
- The post-confirmation detach path must bypass the close guard exactly once so
  it cannot reopen the same prompt or close without creating the window.
- If native window creation fails, retain the original tab and its dirty state.

Add tests or an integration harness covering dirty Save, Discard, and Cancel,
native detach failure, and clean-tab detach.

### 6. Keep reload results bound to the requested tab — implemented

`reloadActiveFile` captures `targetTabId` and `targetPath`, reads before
updating state, updates only the captured tab, and synchronizes the active
stores only when that tab remains active (`src/lib/file-actions.ts:105-140`).
It also aborts when the target tab's path no longer matches the captured path
after the read, so a concurrent Save As/path retarget cannot be overwritten.

Implementation requirements (all satisfied in the current source):

- Ask for confirmation before replacing dirty text.
- Read the file first.
- Only after a successful read and store update does the requested tab become
  clean.
- If reading fails or the user cancels, the original text and dirty state are
  preserved.
- External file-watch reloads follow the same rule.

Tests in `tests/file-actions.test.ts` cover success, read failure, user
cancellation, switching to another tab during the read, and path retargeting
during the read.

### 7. Finish filesystem capability verification

The unused `write_file_raw` command has been removed and the
`fs:allow-write-text-file` scope no longer contains `/**`. Read and watch
capabilities still contain `/**` entries, so the full capability set has not
been minimized or validated for path escape behavior.

Implementation requirements:

- Keep all writes through `@tauri-apps/plugin-fs` unless a native command is
  demonstrably required.
- Keep the write scope at the narrowest level that still supports Save and Save
  As for files selected by the user, and document the behavior for paths
  outside the listed home/document/download scopes.
- Verify saving outside the home/document/download directories on each OS.
- Test symlink/path escape behavior and ensure the scope cannot be used as an
  arbitrary file-write primitive by unrelated frontend code.
- Keep the command-handler list and capability file free of unused write APIs.

### 8. Prove the release workflow works from a clean checkout

The workflow runs frontend checks/tests and Rust tests in the Ubuntu `quality`
job. Windows and macOS also run Rust tests before their bundle commands; they
depend on `quality` rather than repeating the frontend checks. None of these
jobs has run for this uncommitted working tree.

Before publishing:

- Ensure `npm ci` succeeds from a clean checkout.
- Run `npm run check` and `npm test`.
- Run `cargo fmt --check` and `cargo test --manifest-path src-tauri/Cargo.toml`.
- Confirm the platform-appropriate Rust tests and platform-specific path
  assertions pass on Windows and macOS.
- Confirm the tag workflow builds all intended bundles.
- Confirm artifact upload happens only for a release tag.
- Confirm branch and pull-request jobs do not publish artifacts.

The Rust path tests in `src-tauri/src/lib.rs` are now platform-gated for native
path behavior. Do not treat synthetic Windows strings executed on Linux as
proof of Windows path behavior; the Windows job must still execute successfully.

## P1 Functional Hardening

These items should be completed before a public release unless explicitly
accepted as known limitations.

### File watcher lifecycle

Review `src/lib/file-watcher.ts` and its effect in
`src/components/ViewerContainer.svelte`.

- Generation checks and handle teardown are implemented in
  `src/lib/file-watcher.ts:16-118`. Tests now cover basic replacement,
  concurrent starts, a delayed `watch()` resolution superseded by a newer
  start, and stale callbacks from an older generation being ignored.
- Remaining: a real/native smoke test for debounce timers, remote/GVFS
  fallback, and deleted files.
- Ensure an old asynchronous file read cannot replace a newly active path. The
  current callback checks the active path after reading, but a path that changes
  away and back during the same read is not covered.
- Clear timers and unwatch handles on component destruction.

### Detach and reattach safety

Review `detachTab` in `src/stores/content.ts` and `detach_tab` in
`src-tauri/src/lib.rs`.

- The dirty-tab Save/Discard/Cancel continuation is implemented but not covered
  by a ViewerContainer/UI integration test; see P0 item 5.
- If closing the original tab is rejected, do not leave an unintended second
  detached copy behind.
- `src-tauri/src/lib.rs:77-100` places `text` in the detached window query
  string, and `src/App.svelte:96-109` reads it for untitled tabs. There is no
  size bound or IPC/session transport for large untitled documents.
- Verify reattach preserves the latest text, path, dirty state, and window
  close behavior.

### Mermaid theme cache

`src/lib/mermaid-renderer.ts` includes the theme in the SVG cache key.
`ViewerContainer.svelte` removes `data-processed` from visible Mermaid nodes on
theme changes and schedules a forced render. The current automated test covers
separate cache keys, not the component lifecycle or a real theme switch.

Keep the theme-change invalidation synchronized with Mermaid initialization and
avoid removing nodes that are already marked `data-rendering`. Add a component
or browser-level test that renders the same DOM in light mode, switches to dark
mode, and verifies a new render/cache entry is used.

### CSP and rendered content

The CSP in `src-tauri/tauri.conf.json` allows only `self`, `data:`, and `blob:`
image sources. Verify this matches the intended Markdown behavior:

- local images
- `data:` images
- remote HTTP(S) images, if supported by the product
- Mermaid SVG output
- KaTeX assets
- print output

If remote images are intentionally supported, update the CSP and sanitizer
policy deliberately. If they are intentionally blocked, document that behavior
and test it.

### Input validation and file permissions

Review the relationship between custom Rust commands and
`src-tauri/capabilities/default.json`.

- Test path traversal, null bytes, symlinks, missing files, directories, and
  files over the size limit.
- Confirm selected files outside the common home/document directories can be
  opened and saved on every supported OS.
- The 100 MB `MAX_FILE_BYTES` limit currently applies in Rust
  `read_file_safe` only; plugin-fs writes do not pass through that check. Decide
  whether writes require the same limit and test the chosen behavior.
- Keep capabilities no broader than the product requires.

## Test Coverage Required Before Release

The current tests cover selected renderer, localization, content-store, save,
reload, and watcher behavior. The following release-critical paths still need
direct coverage:

- close-tab Save, Discard, and Cancel (UI integration)
- application close with clean, path-backed dirty, and untitled dirty tabs
- external file change while clean and while dirty
- watcher cleanup and rapid path changes (native events)
- detach/reattach behavior (UI integration)
- dirty-tab detach Save, Discard, Cancel, and native failure behavior (UI
  integration)
- Mermaid light/dark cache invalidation (component lifecycle)
- renderer sanitization and CSP-compatible image behavior
- cross-platform path validation (native CI)

UI smoke testing is also required because jsdom tests do not exercise Tauri
dialogs, native filesystem permissions, CodeMirror lifecycle, WebKit print
behavior, file associations, or real window events.

## Manual Release Smoke Test

Run this on each supported platform using the built installer or bundle:

1. Launch FeatherMD with no arguments and confirm the product name, icon, and
   default window behavior.
2. Open a Markdown file through the file picker and through the OS file
   association.
3. Edit, save, Save As, close, and reopen the file.
4. Create multiple tabs, edit two tabs, switch tabs during a save, and verify no
   text is written to the wrong path.
5. Enable autosave, edit a path-backed file, and verify the file changes on
   disk.
6. Modify a clean file externally and verify it reloads.
7. Modify a dirty file externally and verify the conflict prompt preserves the
   user's version until Reload is selected.
8. Close a dirty tab and the application, exercising Save, Discard, and Cancel.
9. Detach and reattach both clean and dirty tabs.
10. Render Mermaid diagrams in light and dark themes, switch tabs, and print a
    document containing Markdown, images, KaTeX, and Mermaid content.
11. Launch a second FeatherMD instance with a Markdown path and verify the file
    is forwarded to the existing instance.
12. Install over the previous version and confirm session/settings migration.

Record platform, OS version, artifact filename, test result, and any known
limitation in the release notes.

## Artifact and Installer Checklist

After the first successful tagged build:

- Inspect every generated filename under
  `src-tauri/target/release/bundle/`.
- Verify `install.sh` discovers the actual `.deb`, `.rpm`, `.AppImage`, `.msi`,
  and `.dmg` names.
- Verify `install.ps1` downloads and installs the actual `.msi` on a real
  Windows host (elevated session, `-PurgeData` included).
- Verify the release contains all artifacts expected by README installation
  instructions.
- Download each artifact from the published release, not from the build
  workspace.
- Compute the MSI SHA-256 and replace `PENDING` in
  `winget/artyfex.FeatherMD.installer.yaml`.
- Validate all three Winget manifests with the current Winget schema/tooling.
- Test upgrade from the previous ArtyMD installation if migration is supported.
- Test `install.sh --purge-data` and confirm it removes only FeatherMD data plus
  explicitly supported legacy data.
- Confirm unsigned-binary warnings in README match the actual signing state.

## Definition Of Done

The refactor is deployable only when all of these are true:

- [x] FeatherMD has one canonical repository and all URLs resolve.
- [x] A new, unused release version is consistent across app/package metadata.
- [x] All intended source, tests, and configuration files are tracked.
- [x] Clean-file opening does not create a false dirty state.
- [x] Async saves cannot update the wrong tab or overwrite newer same-tab edits.
- [ ] Dirty-tab detachment resumes correctly after Save, Discard, and Cancel.
- [x] Failed reloads preserve the user's dirty content.
- [x] Reload results stay bound to the requested tab and path.
- [ ] Native filesystem commands and capabilities are minimized and tested.
- [ ] Filesystem write scope is not broader than the supported user-selected
  file workflow.
- [x] Frontend checks, frontend tests, formatting, and local Rust tests pass.
- [ ] Windows, Linux, and macOS build jobs succeed as applicable (on CI tag push).
- [ ] Release artifacts install and launch on each supported platform.
- [ ] The Winget checksum is real and the manifests validate (post-release MSI SHA).
- [ ] Manual smoke testing is recorded for every supported platform.
- [ ] Release notes identify signing status, known limitations, and rollback
      instructions.

## Suggested Implementation Order

1. ~~Resolve repository identity and choose the next release version.~~ Done
   (2026-08-17): repository renamed to `feather-md`, remote updated, all URLs
   canonical.
2. ~~Track the complete refactor and prove a clean checkout is reproducible.~~
   Done (2026-08-17): all source, tests, and config committed.
3. Complete dirty-detach integration coverage and untitled Discard semantics.
4. Verify filesystem scopes, CSP behavior, and native path tests on each OS.
5. Run the complete frontend, Rust, and platform bundle checks in CI.
6. Publish a release candidate and execute the manual smoke test.
7. Populate the Winget checksum and validate installer metadata.
8. Tag and publish the final FeatherMD release.
