import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import * as paths from '../../src/paths';
import { reinstallSkill, renameSkill, applyRenameAfterInstall } from '../../src/dedup/resolve';
import type { InstalledSkillRecord } from '../../src/types';

describe('dedup resolve', () => {
  let workdir: string;
  let installerHomeDir: string;
  beforeAll(async () => {
    workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'work-'));
    installerHomeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inh-'));
    vi.spyOn(paths, 'installerHome').mockReturnValue(installerHomeDir);
    vi.spyOn(paths, 'contentRepoDir').mockReturnValue(path.join(installerHomeDir, 'agent-extensions'));
    vi.spyOn(paths, 'externalDir').mockImplementation((n) => path.join(installerHomeDir, 'external', n));
    // fake content repo
    await fs.outputFile(path.join(installerHomeDir, 'agent-extensions/skills/wf/x/SKILL.md'),
      '---\nname: x\ndescription: bundled\n---\nbody');
    // fake external repo
    await fs.outputFile(path.join(installerHomeDir, 'external/ext-skills/skills/f/SKILL.md'),
      '---\nname: f\ndescription: external\n---\nbody');
  });
  afterAll(async () => { vi.restoreAllMocks(); await fs.remove(workdir); await fs.remove(installerHomeDir); });

  describe('reinstallSkill', () => {
    it('bundled: removes old dir and copies from content repo', async () => {
      const dst = path.join(workdir, 'skills');
      // 先放一个假旧目录
      await fs.outputFile(path.join(dst, 'x/OLD'), 'old');
      const canonical: InstalledSkillRecord = { kind: 'bundled', sourcePath: 'skills/wf/x', sha: 'old' };
      const rec = await reinstallSkill('x', canonical, dst);
      expect(rec.kind).toBe('bundled');
      expect(await fs.pathExists(path.join(dst, 'x/SKILL.md'))).toBe(true);
      expect(await fs.pathExists(path.join(dst, 'x/OLD'))).toBe(false); // 旧文件已删
    });
    it('external: removes old symlink and re-links', async () => {
      const dst = path.join(workdir, 'skills');
      // 先放一个假旧文件
      await fs.outputFile(path.join(dst, 'f/OLD'), 'old');
      const canonical: InstalledSkillRecord = {
        kind: 'external', repo: 'ext-skills', subPath: 'skills/f', repoCommit: 'abc', sha: 'old',
      };
      const rec = await reinstallSkill('f', canonical, dst);
      expect(rec.kind).toBe('external');
      const stat = await fs.lstat(path.join(dst, 'f'));
      expect(stat.isSymbolicLink()).toBe(true);
    });
  });

  describe('renameSkill', () => {
    it('bundled: renames dir and updates SKILL.md name', async () => {
      const root = path.join(workdir, 'agent1');
      await fs.ensureDir(path.join(root, 'skills/old'));
      await fs.outputFile(path.join(root, 'skills/old/SKILL.md'),
        '---\nname: old\ndescription: foo\n---\nbody');
      const rec: InstalledSkillRecord = { kind: 'bundled', sourcePath: 'p', sha: 'h' };
      const ok = await renameSkill(root, 'old', 'new', rec);
      expect(ok).toBe(true);
      expect(await fs.pathExists(path.join(root, 'skills/new/SKILL.md'))).toBe(true);
      expect(await fs.pathExists(path.join(root, 'skills/old'))).toBe(false);
      const text = await fs.readFile(path.join(root, 'skills/new/SKILL.md'), 'utf8');
      expect(text).toContain('name: new');
      expect(text).not.toContain('name: old');
    });
    it('external: removes symlink, copies dir, updates SKILL.md name (source not polluted)', async () => {
      const root = path.join(workdir, 'agent2');
      const linkTarget = path.join(installerHomeDir, 'external/ext-skills/skills/f');
      // 先创建 symlink
      await fs.ensureDir(path.join(root, 'skills'));
      await fs.symlink(linkTarget, path.join(root, 'skills/f'));
      const rec: InstalledSkillRecord = {
        kind: 'external', repo: 'ext-skills', subPath: 'skills/f', linkTarget, sha: 'h',
      };
      const ok = await renameSkill(root, 'f', 'f-renamed', rec);
      expect(ok).toBe(true);
      // 新名是普通目录（非 symlink）
      const stat = await fs.lstat(path.join(root, 'skills/f-renamed'));
      expect(stat.isDirectory()).toBe(true);
      expect(stat.isSymbolicLink()).toBe(false);
      // SKILL.md name 已改
      const text = await fs.readFile(path.join(root, 'skills/f-renamed/SKILL.md'), 'utf8');
      expect(text).toContain('name: f-renamed');
      // 源 repo 未被污染
      const srcText = await fs.readFile(path.join(linkTarget, 'SKILL.md'), 'utf8');
      expect(srcText).toContain('name: f');
      expect(srcText).not.toContain('name: f-renamed');
    });
    it('returns false when SKILL.md has no name field', async () => {
      const root = path.join(workdir, 'agent3');
      await fs.outputFile(path.join(root, 'skills/noname/SKILL.md'), '---\ndescription: foo\n---\nbody');
      const rec: InstalledSkillRecord = { kind: 'bundled', sourcePath: 'p', sha: 'h' };
      const ok = await renameSkill(root, 'noname', 'renamed', rec);
      expect(ok).toBe(false);
      expect(await fs.pathExists(path.join(root, 'skills/renamed/SKILL.md'))).toBe(true);
    });
  });

  describe('applyRenameAfterInstall', () => {
    it('updates SKILL.md name field in place', async () => {
      const dir = path.join(workdir, 'apply1');
      await fs.outputFile(path.join(dir, 'SKILL.md'), '---\nname: old\n---\nbody');
      const ok = await applyRenameAfterInstall(dir, 'new');
      expect(ok).toBe(true);
      const text = await fs.readFile(path.join(dir, 'SKILL.md'), 'utf8');
      expect(text).toContain('name: new');
    });
    it('returns false when SKILL.md missing', async () => {
      const ok = await applyRenameAfterInstall(path.join(workdir, 'nomd'), 'new');
      expect(ok).toBe(false);
    });
  });
});
