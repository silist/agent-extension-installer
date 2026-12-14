import simpleGit, { SimpleGit } from 'simple-git';
import fs from 'fs-extra';
import path from 'node:path';

const CLONE_TIMEOUT_MS = 30_000;
const FETCH_TIMEOUT_MS = 30_000;

/**
 * Wraps a promise with a timeout that rejects with a descriptive error.
 */
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
    p.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
  });
}

export async function cloneOrUpdate(repoUrl: string, dest: string): Promise<{ commit: string; updated: boolean }> {
  const exists = await fs.pathExists(path.join(dest, '.git'));
  if (!exists) {
    await fs.ensureDir(path.dirname(dest));
    try {
      await withTimeout(
        simpleGit(path.dirname(dest)).clone(repoUrl, path.basename(dest)),
        CLONE_TIMEOUT_MS,
        `git clone ${repoUrl}`,
      );
    } catch (e: any) {
      // Clean up partial clone so a retry can succeed
      await fs.remove(dest);
      throw new Error(`Failed to clone ${repoUrl}: ${e.message}`);
    }
    const sha = await currentCommit(dest);
    return { commit: sha, updated: true };
  }
  const git: SimpleGit = simpleGit(dest);
  const before = await currentCommit(dest);
  try {
    await withTimeout(git.fetch(['--all']), FETCH_TIMEOUT_MS, `git fetch ${repoUrl}`);
  } catch (e: any) {
    throw new Error(`Failed to fetch ${repoUrl}: ${e.message}`);
  }
  const branch = (await git.revparse(['--abbrev-ref', 'HEAD'])).trim();
  await git.reset(['--hard', `origin/${branch}`]);
  const after = await currentCommit(dest);
  return { commit: after, updated: before !== after };
}

export async function currentCommit(dir: string): Promise<string> {
  return (await simpleGit(dir).revparse(['HEAD'])).trim();
}
