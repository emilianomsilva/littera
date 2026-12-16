import {
  LanguageDescription,
  LanguageSupport,
  StreamLanguage,
  type Language,
} from '@codemirror/language';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { typstLanguage } from './typstLanguage';

// JS/HTML/CSS are already part of the static Markdown language support (HTML
// tags inside Markdown); the remaining language packs load lazily the first
// time a fenced code block with a matching info string is rendered.
const languages: LanguageDescription[] = [
  LanguageDescription.of({
    name: 'JavaScript',
    alias: ['js', 'jsx', 'typescript', 'ts', 'tsx'],
    support: javascript({ jsx: true, typescript: true }),
  }),
  LanguageDescription.of({
    name: 'Python',
    alias: ['py'],
    load: () => import('@codemirror/lang-python').then((m) => m.python()),
  }),
  LanguageDescription.of({
    name: 'HTML',
    alias: ['htm', 'xml', 'svg', 'vue'],
    support: html(),
  }),
  LanguageDescription.of({
    name: 'CSS',
    alias: ['scss', 'less'],
    support: css(),
  }),
  LanguageDescription.of({
    name: 'JSON',
    alias: ['jsonc'],
    load: () => import('@codemirror/lang-json').then((m) => m.json()),
  }),
  LanguageDescription.of({
    name: 'Rust',
    alias: ['rs'],
    load: () => import('@codemirror/lang-rust').then((m) => m.rust()),
  }),
  LanguageDescription.of({
    name: 'C++',
    alias: ['c', 'cpp', 'cc', 'cxx', 'h', 'hpp', 'java', 'cs', 'csharp'],
    load: () => import('@codemirror/lang-cpp').then((m) => m.cpp()),
  }),
  LanguageDescription.of({
    name: 'Go',
    alias: ['golang'],
    load: () => import('@codemirror/lang-go').then((m) => m.go()),
  }),
  LanguageDescription.of({
    name: 'YAML',
    alias: ['yml'],
    load: () => import('@codemirror/lang-yaml').then((m) => m.yaml()),
  }),
  LanguageDescription.of({
    name: 'Shell',
    alias: ['sh', 'bash', 'zsh', 'console'],
    load: () => import('@codemirror/legacy-modes/mode/shell').then((m) => new LanguageSupport(StreamLanguage.define(m.shell))),
  }),
  LanguageDescription.of({
    name: 'Typst',
    alias: ['typ'],
    support: new LanguageSupport(typstLanguage),
  }),
];

export function codeLanguageFor(info: string): Language | LanguageDescription | null {
  const name = info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!name) return null;
  if (name === 'typst' || name === 'typ') return typstLanguage;
  return LanguageDescription.matchLanguageName(languages, name, false);
}

export const codeLanguages = languages;
