import os from 'node:os';
import path from 'node:path';

/** Top-level names in a skills dir that reclaim never deletes. */
export const SKIP_NAMES = new Set([
  '.git',
  '.history',
  '__MACOSX',
  '.codebuddy',
  '.cursor',
  'README.md',
  '.gitignore',
  '.managed-by-agent-ext',
]);

export interface SkillsRootStatus {
  path: string;
  exists: boolean;
  isSymlink: boolean;
  isDirectory: boolean;
  symlinkTarget?: string;
}

export interface UnmanagedEntry {
  name: string;
  path: string;
}

export function isSkippedName(name: string): boolean {
  return SKIP_NAMES.has(name) || (name.startsWith('.') && name !== '.managed-by-agent-ext');
}

export function unmanagedNames(diskNames: string[], managedNames: Iterable<string>): string[] {
  const managed = new Set(managedNames);
  return diskNames.filter(n => !isSkippedName(n) && !managed.has(n)).sort();
}

export function classifySkillsRoot(opts: {
  exists: boolean;
  isSymlink: boolean;
  isDirectory: boolean;
  symlinkTarget?: string;
  path: string;
}): SkillsRootStatus {
  return {
    path: opts.path,
    exists: opts.exists,
    isSymlink: opts.isSymlink,
    isDirectory: opts.isDirectory,
    symlinkTarget: opts.symlinkTarget,
  };
}

/**
 * Extra unmanaged skill dirs to empty during reclaim.
 * ~/.agents/skills is the canonical shared skills store managed by agent-ext,
 * so it is no longer treated as an unmanaged extra root by default.
 */
export function defaultExtraSkillRoots(_home = os.homedir()): string[] {
  return [];
}

export const EXTRA_ROOT_README = [
  'This directory is emptied by `agent-ext reclaim`.',
  '',
  'Cursor auto-loads ~/.agents/skills in addition to ~/.cursor/skills.',
  'Install skills with `agent-ext add`, not npx skills / other CLIs.',
  '',
].join('\n');
