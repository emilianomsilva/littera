import { readFile, writeFile } from './api';

export const WORKSPACE_ORDER_FILE = '.littera-workspace.json';

export interface WorkspaceOrder {
  version: 1;
  /** Directory key (relative to workspace root, "/" separated, "" = root) -> child names in display order. */
  order: Record<string, string[]>;
}

export function emptyWorkspaceOrder(): WorkspaceOrder {
  return { version: 1, order: {} };
}

function trimTrailingSep(p: string): string {
  return p.replace(/[\\/]+$/, '');
}

export function parentDirOf(p: string): string {
  const clean = trimTrailingSep(p);
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return idx > 0 ? clean.slice(0, idx) : clean;
}

export function baseNameOf(p: string): string {
  const clean = trimTrailingSep(p);
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

export function isPathWithin(root: string, p: string): boolean {
  const r = trimTrailingSep(root);
  const c = trimTrailingSep(p);
  if (!r || !c) return false;
  return c === r || c.startsWith(r + '/') || c.startsWith(r + '\\');
}

/** Relative directory key used in WorkspaceOrder, or null when outside the workspace. */
export function orderDirKey(root: string, dir: string): string | null {
  const r = trimTrailingSep(root);
  const d = trimTrailingSep(dir);
  if (!isPathWithin(r, d)) return null;
  if (d === r) return '';
  const rel = d.slice(r.length).replace(/^[\\/]+/, '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!rel || rel.split('/').some((seg) => seg === '..')) return null;
  return rel;
}

/** Relative key for an arbitrary file/folder path. */
function orderPathKey(root: string, p: string): string {
  const r = trimTrailingSep(root);
  const clean = trimTrailingSep(p);
  if (!isPathWithin(r, clean)) return '';
  return clean.slice(r.length).replace(/^[\\/]+/, '').replace(/\\/g, '/');
}

export function workspaceOrderMetaPath(root: string): string {
  return `${trimTrailingSep(root)}/${WORKSPACE_ORDER_FILE}`;
}

export function parseWorkspaceOrder(raw: string | null | undefined): WorkspaceOrder {
  if (!raw) return emptyWorkspaceOrder();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return emptyWorkspaceOrder();
    const source = (parsed as { order?: unknown }).order;
    const order: Record<string, string[]> = {};
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
        if (!Array.isArray(value)) continue;
        const seen = new Set<string>();
        const names: string[] = [];
        for (const item of value) {
          if (typeof item !== 'string' || !item || seen.has(item)) continue;
          seen.add(item);
          names.push(item);
        }
        if (names.length > 0) order[key.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')] = names;
      }
    }
    return { version: 1, order };
  } catch {
    return emptyWorkspaceOrder();
  }
}

export function serializeWorkspaceOrder(order: WorkspaceOrder): string {
  return `${JSON.stringify(order, null, 2)}\n`;
}

export async function loadWorkspaceOrder(root: string): Promise<WorkspaceOrder> {
  try {
    const raw = await readFile(workspaceOrderMetaPath(root));
    return parseWorkspaceOrder(raw);
  } catch {
    // Missing/unreadable metadata simply means "no custom order yet".
    return emptyWorkspaceOrder();
  }
}

export async function saveWorkspaceOrder(root: string, order: WorkspaceOrder): Promise<void> {
  await writeFile(workspaceOrderMetaPath(root), serializeWorkspaceOrder(order), null);
}

export function setDirectoryOrder(
  order: WorkspaceOrder,
  root: string,
  dir: string,
  names: string[],
): WorkspaceOrder {
  const key = orderDirKey(root, dir);
  if (key === null) return order;
  const next: WorkspaceOrder = { version: 1, order: { ...order.order } };
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    deduped.push(name);
  }
  if (deduped.length > 0) next.order[key] = deduped;
  else delete next.order[key];
  return next;
}

/** Removes a file/folder and any per-folder ordering entries beneath it. */
export function removePathFromOrder(order: WorkspaceOrder, root: string, removedPath: string): WorkspaceOrder {
  const parentKey = orderDirKey(root, parentDirOf(removedPath));
  const name = baseNameOf(removedPath);
  const rel = orderPathKey(root, removedPath);
  const next: WorkspaceOrder = { version: 1, order: { ...order.order } };

  if (parentKey !== null && next.order[parentKey]) {
    const kept = next.order[parentKey].filter((n) => n !== name);
    if (kept.length > 0) next.order[parentKey] = kept;
    else delete next.order[parentKey];
  }
  for (const key of Object.keys(next.order)) {
    if (key === rel || key.startsWith(rel + '/')) delete next.order[key];
  }
  return next;
}

/** Keeps custom positions stable across a file or folder rename. */
export function renamePathInOrder(
  order: WorkspaceOrder,
  root: string,
  oldPath: string,
  newPath: string,
): WorkspaceOrder {
  const oldParentKey = orderDirKey(root, parentDirOf(oldPath));
  const newParentKey = orderDirKey(root, parentDirOf(newPath));
  const oldName = baseNameOf(oldPath);
  const newName = baseNameOf(newPath);
  const oldRel = orderPathKey(root, oldPath);
  const newRel = orderPathKey(root, newPath);
  const next: WorkspaceOrder = { version: 1, order: { ...order.order } };

  if (oldParentKey !== null && newParentKey !== null && oldParentKey === newParentKey) {
    const list = next.order[oldParentKey];
    if (list) {
      const replaced: string[] = [];
      for (const n of list) {
        const mapped = n === oldName ? newName : n;
        if (!replaced.includes(mapped)) replaced.push(mapped);
      }
      next.order[oldParentKey] = replaced;
    }
  }

  if (oldRel && newRel && oldRel !== newRel) {
    for (const key of Object.keys(next.order)) {
      if (key === oldRel) {
        next.order[newRel] = next.order[key];
        delete next.order[key];
      } else if (key.startsWith(oldRel + '/')) {
        next.order[newRel + key.slice(oldRel.length)] = next.order[key];
        delete next.order[key];
      }
    }
  }
  return next;
}
