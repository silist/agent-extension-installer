import path from 'node:path';
import fs from 'fs-extra';
import { externalDir } from '../paths.js';
import { cloneOrUpdate, currentCommit } from '../git.js';
import type { ExternalRepo } from '../types.js';
import { log } from '../util/logger.js';

export interface ExternalSkillCandidate {
  name: string;          // skill name (= dir basename containing SKILL.md)
  subPath: string;       // path inside the repo, e.g. skills/productivity/caveman
  group?: string;        // immediate parent dir name relative to skills_dir, used for UI grouping
}

export interface ExternalRepoResult {
  dir: string;
  commit: string;
  failed?: true;
  error?: string;
}

export async function ensureExternalRepo(repo: ExternalRepo): Promise<ExternalRepoResult> {
  const dir = externalDir(repo.name);
  try {
    const r = await cloneOrUpdate(repo.url, dir);
    return { dir, commit: r.commit };
  } catch (e: any) {
    log.warn(`Could not clone ${repo.name} (${repo.url}): ${e.message}`);
    return { dir, commit: '', failed: true, error: e.message };
  }
}

export async function listSkillsInRepo(repo: ExternalRepo): Promise<ExternalSkillCandidate[]> {
  const dir = externalDir(repo.name);
  const root = repo.skills_dir === '.' ? dir : path.join(dir, repo.skills_dir);
  const out: ExternalSkillCandidate[] = [];

  if (!(await fs.pathExists(root))) {
    log.warn(`${repo.name}: skills_dir "${repo.skills_dir}" not found in repo — skipping`);
    return out;
  }

  async function walk(d: string, depth: number, parents: string[]): Promise<void> {
    if (depth > 4) return;
    const entries = await fs.readdir(d, { withFileTypes: true });
    if (entries.some(e => e.isFile() && e.name === 'SKILL.md')) {
      const subPath = path.relative(dir, d);
      const name = path.basename(d);
      const group = parents[0];
      out.push({ name, subPath, group });
      return;
    }
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith('.')) {
        await walk(path.join(d, e.name), depth + 1, [...parents, e.name]);
      }
    }
  }
  await walk(root, 0, []);
  return out.sort((a, b) => (a.group ?? '').localeCompare(b.group ?? '') || a.name.localeCompare(b.name));
}

export async function externalCommit(repo: ExternalRepo): Promise<string> {
  return currentCommit(externalDir(repo.name));
}
