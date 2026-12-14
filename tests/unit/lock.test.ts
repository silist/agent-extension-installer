import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { readLock, writeLock, ensureAgentEntry, emptyLock } from '../../src/lock';

describe('lock', () => {
  it('reads missing as emptyLock', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lock-'));
    const file = path.join(tmp, 'lock.json');
    expect(await readLock(file)).toEqual(emptyLock('git@x', '', new Date(0).toISOString()));
    await fs.remove(tmp);
  });
  it('round-trips', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lock-'));
    const file = path.join(tmp, 'lock.json');
    const lock = emptyLock('git@x', 'abc', '2026-01-01T00:00:00Z');
    ensureAgentEntry(lock, 'codebuddy', 'global', '/r');
    lock.agents.codebuddy.skills['s1'] = { kind: 'bundled', sourcePath: 'p', sha: 'h' };
    await writeLock(file, lock);
    const back = await readLock(file);
    expect(back.agents.codebuddy.skills.s1.sha).toBe('h');
    await fs.remove(tmp);
  });
  it('round-trips renamedFrom field', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lock-'));
    const file = path.join(tmp, 'lock.json');
    const lock = emptyLock('git@x', 'abc', '2026-01-01T00:00:00Z');
    ensureAgentEntry(lock, 'codebuddy', 'global', '/r');
    lock.agents.codebuddy.skills['find-skills-vercel'] = {
      kind: 'external',
      repo: 'vercel-labs-skills',
      subPath: 'skills/find-skills',
      repoCommit: 'abc123',
      linkTarget: '/external/vercel-labs-skills/skills/find-skills',
      sha: 'h',
      renamedFrom: 'find-skills',
    };
    await writeLock(file, lock);
    const back = await readLock(file);
    expect(back.agents.codebuddy.skills['find-skills-vercel'].renamedFrom).toBe('find-skills');
    await fs.remove(tmp);
  });
});
