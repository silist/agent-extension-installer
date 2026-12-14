import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import * as paths from '../../src/paths';
import { ensureExternalRepo, listSkillsInRepo } from '../../src/content/external-clone';

describe('external-clone (integration)', () => {
  let upstream: string;
  let installerHomeDir: string;
  beforeAll(async () => {
    upstream = await fs.mkdtemp(path.join(os.tmpdir(), 'upx-'));
    installerHomeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inh-'));
    vi.spyOn(paths, 'externalDir').mockImplementation((n) => path.join(installerHomeDir, 'external', n));
    const git = simpleGit(upstream);
    await git.init(['--initial-branch=master']);
    await git.addConfig('user.email', 'x@y'); await git.addConfig('user.name', 't');
    // Override global excludesFile that ignores *.md
    await git.addConfig('core.excludesFile', '/dev/null');
    await fs.outputFile(path.join(upstream, 'skills/productivity/caveman/SKILL.md'), '---\nname: caveman\n---\n');
    await fs.outputFile(path.join(upstream, 'skills/engineering/tdd/SKILL.md'), '---\nname: tdd\n---\n');
    await git.add('.').commit('init');
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.remove(upstream); await fs.remove(installerHomeDir);
  });
  it('clones and lists skills with group', async () => {
    const dest = path.join(installerHomeDir, 'external', 'mp-skills');
    await fs.remove(dest);
    await ensureExternalRepo({ name: 'mp-skills', url: upstream, skills_dir: 'skills/' });
    const list = await listSkillsInRepo({ name: 'mp-skills', url: upstream, skills_dir: 'skills/' });
    expect(list.map(s => s.name).sort()).toEqual(['caveman', 'tdd']);
    expect(list.find(s => s.name === 'caveman')!.group).toBe('productivity');
    expect(list.find(s => s.name === 'tdd')!.group).toBe('engineering');
  }, 30000);
  it('returns empty list when skills_dir does not exist', async () => {
    const dest = path.join(installerHomeDir, 'external', 'mp-skills');
    await fs.remove(dest);
    await ensureExternalRepo({ name: 'mp-skills', url: upstream, skills_dir: 'skills/' });
    const list = await listSkillsInRepo({ name: 'mp-skills', url: upstream, skills_dir: 'nonexistent/' });
    expect(list).toEqual([]);
  }, 30000);
});
