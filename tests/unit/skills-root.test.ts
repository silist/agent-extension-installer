import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { ensureOwnedSkillsRoot } from '../../src/installers/skill';

describe('ensureOwnedSkillsRoot', () => {
  let dir: string;
  beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'skroot-')); });
  afterEach(async () => { await fs.remove(dir); });

  it('creates a missing directory', async () => {
    const root = path.join(dir, 'skills');
    const r = await ensureOwnedSkillsRoot(root);
    expect(r.brokeSymlink).toBe(false);
    expect((await fs.lstat(root)).isDirectory()).toBe(true);
  });

  it('replaces a symlink with a real directory without deleting the target', async () => {
    const target = path.join(dir, 'codebuddy-skills');
    await fs.outputFile(path.join(target, 'keep-me', 'SKILL.md'), 'x');
    const root = path.join(dir, 'cursor-skills');
    await fs.symlink(target, root);
    const r = await ensureOwnedSkillsRoot(root);
    expect(r.brokeSymlink).toBe(true);
    expect(r.previousTarget).toBe(target);
    const st = await fs.lstat(root);
    expect(st.isSymbolicLink()).toBe(false);
    expect(st.isDirectory()).toBe(true);
    expect(await fs.pathExists(path.join(target, 'keep-me', 'SKILL.md'))).toBe(true);
    expect(await fs.readdir(root)).toEqual([]);
  });
});
