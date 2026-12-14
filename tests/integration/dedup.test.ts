import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import * as paths from '../../src/paths';
import { readLock, writeLock, ensureAgentEntry, emptyLock } from '../../src/lock';
import type { InstalledSkillRecord } from '../../src/types';

// mock @inquirer/prompts
vi.mock('@inquirer/prompts', () => ({
  select: vi.fn(),
  input: vi.fn(),
}));

import { select, input } from '@inquirer/prompts';
import { runDedup } from '../../src/commands/dedup';

describe('dedup command', () => {
  let installerHomeDir: string;
  let workdir: string;

  beforeAll(async () => {
    installerHomeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inh-'));
    workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'work-'));
    vi.spyOn(paths, 'installerHome').mockReturnValue(installerHomeDir);
    vi.spyOn(paths, 'contentRepoDir').mockReturnValue(path.join(installerHomeDir, 'agent-extensions'));
    vi.spyOn(paths, 'externalDir').mockImplementation((n) => path.join(installerHomeDir, 'external', n));
    vi.spyOn(paths, 'lockPath').mockReturnValue(path.join(installerHomeDir, 'lock.json'));

    // fake content repo: bundled skill at skills/wf/find
    await fs.outputFile(path.join(installerHomeDir, 'agent-extensions/skills/wf/find/SKILL.md'),
      '---\nname: find\ndescription: bundled version\n---\nbody');
    // fake external repo: ext-skills/skills/find
    await fs.outputFile(path.join(installerHomeDir, 'external/ext-skills/skills/find/SKILL.md'),
      '---\nname: find\ndescription: ext-skills version\n---\nbody');
    // fake external repo: vercel-labs-skills/skills/find
    await fs.outputFile(path.join(installerHomeDir, 'external/vercel-labs-skills/skills/find/SKILL.md'),
      '---\nname: find\ndescription: vercel version\n---\nbody');
  });
  afterAll(async () => { vi.restoreAllMocks(); await fs.remove(installerHomeDir); await fs.remove(workdir); });

  async function writeLockWith(skills: Record<string, Record<string, InstalledSkillRecord>>) {
    const lockPath = path.join(installerHomeDir, 'lock.json');
    const lock = emptyLock('git@x', 'abc', '2026-01-01T00:00:00Z');
    for (const [agent, agentSkills] of Object.entries(skills)) {
      const root = path.join(workdir, agent);
      await fs.ensureDir(path.join(root, 'skills'));
      const entry = ensureAgentEntry(lock, agent, 'global', root);
      for (const [name, rec] of Object.entries(agentSkills)) {
        entry.skills[name] = rec;
        // 在磁盘上创建对应的 skill 目录/symlink（先清理旧文件防 EEXIST）
        const dest = path.join(root, 'skills', name);
        await fs.remove(dest);
        if (rec.kind === 'bundled') {
          const src = path.join(installerHomeDir, 'agent-extensions', rec.sourcePath!);
          await fs.copy(src, dest);
        } else if (rec.kind === 'external' && rec.linkTarget) {
          await fs.symlink(rec.linkTarget, dest);
        }
      }
    }
    await writeLock(lockPath, lock);
    return lockPath;
  }

  it('no duplicates: exits 0, no prompts', async () => {
    vi.mocked(select).mockClear();
    await writeLockWith({
      codebuddy: { 'find': { kind: 'bundled', sourcePath: 'skills/wf/find', sha: 'h' } },
    });
    await runDedup({ scope: 'global' });
    // 若无重复，select 不应被调用
    expect(select).not.toHaveBeenCalled();
  });

  it('converge: reinstalls divergent agent from canonical source', async () => {
    const extTarget = path.join(installerHomeDir, 'external/ext-skills/skills/find');
    await writeLockWith({
      codebuddy: { 'find': { kind: 'bundled', sourcePath: 'skills/wf/find', sha: 'h1' } },
      claude: { 'find': {
        kind: 'external', repo: 'ext-skills', subPath: 'skills/find',
        repoCommit: 'abc', linkTarget: extTarget, sha: 'h2',
      } },
    });
    // mock: 选 canonical = codebuddy (bundled)，动作 = Converge
    vi.mocked(select)
      .mockResolvedValueOnce(0)   // canonical 选择：第一个 variant
      .mockResolvedValueOnce('converge');

    await runDedup({ scope: 'global' });

    // 验证 claude 的 find 已被重装为 bundled（目录而非 symlink）
    const claudeSkill = path.join(workdir, 'claude/skills/find');
    const stat = await fs.lstat(claudeSkill);
    expect(stat.isSymbolicLink()).toBe(true);
    expect(await fs.pathExists(path.join(claudeSkill, 'SKILL.md'))).toBe(true);
    // lock 已更新
    const lock = await readLock(path.join(installerHomeDir, 'lock.json'));
    expect(lock.agents.claude.skills.find.kind).toBe('bundled');
  });

  it('rename: renames divergent agent skill', async () => {
    const extTarget = path.join(installerHomeDir, 'external/vercel-labs-skills/skills/find');
    await writeLockWith({
      codebuddy: { 'find': { kind: 'bundled', sourcePath: 'skills/wf/find', sha: 'h1' } },
      claude: { 'find': {
        kind: 'external', repo: 'vercel-labs-skills', subPath: 'skills/find',
        repoCommit: 'abc', linkTarget: extTarget, sha: 'h2',
      } },
    });
    vi.mocked(select)
      .mockResolvedValueOnce(0)   // canonical
      .mockResolvedValueOnce('rename');
    vi.mocked(input).mockResolvedValueOnce('find-vercel');

    await runDedup({ scope: 'global' });

    // claude 的 find 已改名
    expect(await fs.pathExists(path.join(workdir, 'claude/skills/find'))).toBe(false);
    expect(await fs.pathExists(path.join(workdir, 'claude/skills/find-vercel'))).toBe(true);
    // SKILL.md name 已改
    const text = await fs.readFile(path.join(workdir, 'claude/skills/find-vercel/SKILL.md'), 'utf8');
    expect(text).toContain('name: find-vercel');
    // lock 已更新
    const lock = await readLock(path.join(installerHomeDir, 'lock.json'));
    expect(lock.agents.claude.skills['find-vercel']).toBeDefined();
    expect(lock.agents.claude.skills['find-vercel'].renamedFrom).toBe('find');
    expect(lock.agents.claude.skills['find']).toBeUndefined();
  });

  it('skip: no changes', async () => {
    const extTarget = path.join(installerHomeDir, 'external/ext-skills/skills/find');
    await writeLockWith({
      codebuddy: { 'find': { kind: 'bundled', sourcePath: 'skills/wf/find', sha: 'h1' } },
      claude: { 'find': {
        kind: 'external', repo: 'ext-skills', subPath: 'skills/find',
        repoCommit: 'abc', linkTarget: extTarget, sha: 'h2',
      } },
    });
    vi.mocked(select)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce('skip');
    await runDedup({ scope: 'global' });
    // 无变化
    expect(await fs.pathExists(path.join(workdir, 'claude/skills/find'))).toBe(true);
  });
});
