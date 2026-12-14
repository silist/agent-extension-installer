import fs from 'fs-extra';
import type { LockFile, AgentLockEntry, Scope } from './types.js';

export function emptyLock(repoUrl: string, commit: string, fetchedAt: string): LockFile {
  return {
    version: 1,
    extensionsRepo: { url: repoUrl, commit, fetchedAt },
    agents: {},
  };
}

export async function readLock(file: string): Promise<LockFile> {
  if (!(await fs.pathExists(file))) return emptyLock('git@x', '', new Date(0).toISOString());
  return fs.readJson(file);
}

export async function writeLock(file: string, lock: LockFile): Promise<void> {
  await fs.outputJson(file, lock, { spaces: 2 });
}

export function ensureAgentEntry(lock: LockFile, agentId: string, scope: Scope, root: string): AgentLockEntry {
  if (!lock.agents[agentId]) {
    lock.agents[agentId] = { scope, root, skills: {}, commands: {}, mcp: {}, rules: {} };
  }
  return lock.agents[agentId];
}
