import { contentRepoDir } from '../paths.js';
import { cloneOrUpdate } from '../git.js';
import { loadConfig } from '../config.js';

export async function ensureContentRepo(): Promise<{ dir: string; commit: string; updated: boolean }> {
  const cfg = await loadConfig();
  const dir = contentRepoDir();
  const r = await cloneOrUpdate(cfg.extensionsRepoUrl, dir);
  return { dir, ...r };
}
