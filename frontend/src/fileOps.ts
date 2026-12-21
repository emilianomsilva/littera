import { applyWikilinkUpdates, previewWikilinkUpdates, renameEntry } from './api';
import { confirmDialog } from './dialogs';
import { t } from './i18n';

/** Returns an error message, or null when the proposed entry name is valid. */
export function validateEntryName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Name cannot be empty';
  if (trimmed === '.' || trimmed === '..') return 'Invalid name';
  if (/[\\/]/.test(trimmed)) return 'Name cannot contain path separators';
  if (trimmed.includes('\0')) return 'Invalid name';
  return null;
}

/** Renames a file/folder on disk, offering to update wikilinks for workspace files. */
export async function renameEntryOnDisk(
  oldPath: string,
  newPath: string,
  wsRoot: string | undefined,
  isDir: boolean,
): Promise<void> {
  if (!isDir && wsRoot) {
    const preview = (await previewWikilinkUpdates(wsRoot, oldPath, newPath).catch(() => null)) as
      | { files?: unknown[]; totalLinks?: number }
      | null;
    await renameEntry(oldPath, newPath);
    if (preview?.files && preview.files.length > 0) {
      const ok = await confirmDialog({
        title: t('dg.updateTitle'),
        message: t('dg.updateMsg', { n: preview.totalLinks ?? preview.files.length, f: preview.files.length }),
        okLabel: t('dg.update'),
      });
      if (ok) await applyWikilinkUpdates(wsRoot, oldPath, newPath, []);
    }
    return;
  }
  await renameEntry(oldPath, newPath);
}
