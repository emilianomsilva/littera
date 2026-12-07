export type DocKind = 'markdown' | 'typst' | 'pdf' | 'bib' | 'plain';

export interface DocFile {
  id: string;
  name: string;
  path: string;
  workspaceId: string;
  kind: DocKind;
  dirty?: boolean;
  content: string;
  /** Content the disk held when we last read or successfully wrote (conflict base). */
  baseContent: string;
  /** Backend session owner + revision when the Document flow is active. */
  owner?: string;
  revision: number;
}

export interface WorkspaceFolder {
  id: string;
  name: string;
  path: string;
}

export interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  isDir?: boolean;
  extension: string | null;
}

export const LANGUAGES = [
  { code: 'en', name: 'English (US)' },
  { code: 'pt', name: 'Português (BR)' },
  { code: 'es', name: 'Español' },
  { code: 'de', name: 'Deutsch' },
  { code: 'fr', name: 'Français' },
  { code: 'it', name: 'Italiano' },
];

export const CSL_STYLES = ['APA 7th', 'Chicago Author-Date', 'IEEE', 'ABNT', 'MLA 9th', 'Nature'];

export const INITIAL_WORKSPACES: WorkspaceFolder[] = [];
