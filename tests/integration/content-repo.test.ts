import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import { cloneOrUpdate } from '../../src/git';

describe('git cloneOrUpdate (integration)', () => {
  let upstream: string;
  let dest: string;
  beforeAll(async () => {
    upstream = await fs.mkdtemp(path.join(os.tmpdir(), 'upstream-'));
    dest = await fs.mkdtemp(path.join(os.tmpdir(), 'dest-'));
    await fs.remove(dest);
    const git = simpleGit(upstream);
    await git.init();
    await git.addConfig('user.email', 'test@test');
    await git.addConfig('user.name', 'test');
    await fs.writeFile(path.join(upstream, 'a.txt'), 'one');
    await git.add('.').commit('first');
    const cur = (await git.revparse(['--abbrev-ref', 'HEAD'])).trim();
    if (cur !== 'master') await git.branch(['-M', 'master']);
  });
  afterAll(async () => { await fs.remove(upstream); await fs.remove(dest); });
  it('clones then updates after upstream change', async () => {
    const r1 = await cloneOrUpdate(upstream, dest);
    expect(r1.updated).toBe(true);
    expect(await fs.pathExists(path.join(dest, 'a.txt'))).toBe(true);
    const r2 = await cloneOrUpdate(upstream, dest);
    expect(r2.updated).toBe(false);
    const git = simpleGit(upstream);
    await fs.writeFile(path.join(upstream, 'b.txt'), 'two');
    await git.add('.').commit('second');
    const r3 = await cloneOrUpdate(upstream, dest);
    expect(r3.updated).toBe(true);
    expect(await fs.pathExists(path.join(dest, 'b.txt'))).toBe(true);
  }, 30000);
});
