import { describe, it, expect } from 'vitest';
import { sourceKeyOf, findDuplicateGroups } from '../../src/dedup/scan';
import type { LockFile, InstalledSkillRecord } from '../../src/types';
import { emptyLock } from '../../src/lock';

describe('sourceKeyOf', () => {
  it('bundled: sourcePath', () => {
    const rec: InstalledSkillRecord = { kind: 'bundled', sourcePath: 'skills/wf/x', sha: 'h' };
    expect(sourceKeyOf(rec)).toBe('bundled:skills/wf/x');
  });
  it('external: repo:subPath', () => {
    const rec: InstalledSkillRecord = { kind: 'external', repo: 'ext-skills', subPath: 'skills/f', sha: 'h' };
    expect(sourceKeyOf(rec)).toBe('external:ext-skills:skills/f');
  });
  it('external missing subPath: falls back to repo only', () => {
    const rec: InstalledSkillRecord = { kind: 'external', repo: 'ext-skills', sha: 'h' };
    expect(sourceKeyOf(rec)).toBe('external:ext-skills');
  });
});

describe('findDuplicateGroups', () => {
  function makeLock(): LockFile {
    return emptyLock('git@x', 'abc', '2026-01-01T00:00:00Z');
  }
  function addSkill(lock: LockFile, agent: string, name: string, rec: InstalledSkillRecord, root = '/r') {
    lock.agents[agent] = lock.agents[agent] ?? { scope: 'global', root, skills: {}, commands: {}, mcp: {}, rules: {} };
    lock.agents[agent].skills[name] = rec;
  }
  const bundled = (sourcePath: string): InstalledSkillRecord => ({ kind: 'bundled', sourcePath, sha: 'h' });
  const ext = (repo: string, subPath: string): InstalledSkillRecord => ({ kind: 'external', repo, subPath, sha: 'h' });

  it('1: same source bundled across agents — not reported', () => {
    const lock = makeLock();
    addSkill(lock, 'codebuddy', 'x', bundled('skills/wf/x'));
    addSkill(lock, 'claude', 'x', bundled('skills/wf/x'));
    expect(findDuplicateGroups(lock)).toEqual([]);
  });
  it('2: different source bundled — reported', () => {
    const lock = makeLock();
    addSkill(lock, 'codebuddy', 'x', bundled('skills/wf/x'));
    addSkill(lock, 'claude', 'x', bundled('skills/wf/y'));
    const g = findDuplicateGroups(lock);
    expect(g).toHaveLength(1);
    expect(g[0].skillName).toBe('x');
    expect(g[0].variants).toHaveLength(2);
  });
  it('3: different repo external — reported', () => {
    const lock = makeLock();
    addSkill(lock, 'codebuddy', 'f', ext('ext-skills', 'skills/f'));
    addSkill(lock, 'claude', 'f', ext('vercel-labs-skills', 'skills/f'));
    expect(findDuplicateGroups(lock)).toHaveLength(1);
  });
  it('4: same repo different subPath — reported', () => {
    const lock = makeLock();
    addSkill(lock, 'codebuddy', 'f', ext('ext-skills', 'skills/a/f'));
    addSkill(lock, 'claude', 'f', ext('ext-skills', 'skills/b/f'));
    expect(findDuplicateGroups(lock)).toHaveLength(1);
  });
  it('5: same source external across agents — not reported', () => {
    const lock = makeLock();
    addSkill(lock, 'codebuddy', 'f', ext('ext-skills', 'skills/f'));
    addSkill(lock, 'claude', 'f', ext('ext-skills', 'skills/f'));
    expect(findDuplicateGroups(lock)).toEqual([]);
  });
  it('6: bundled + external mixed — reported', () => {
    const lock = makeLock();
    addSkill(lock, 'codebuddy', 'f', bundled('skills/wf/f'));
    addSkill(lock, 'claude', 'f', ext('ext-skills', 'skills/f'));
    const g = findDuplicateGroups(lock);
    expect(g).toHaveLength(1);
    expect(g[0].variants).toHaveLength(2);
  });
  it('7: 3 variants 3 sources — reported with 3 variants', () => {
    const lock = makeLock();
    addSkill(lock, 'codebuddy', 'f', ext('ext-skills', 'skills/f'));
    addSkill(lock, 'claude', 'f', ext('vercel-labs-skills', 'skills/f'));
    addSkill(lock, 'cursor', 'f', bundled('skills/wf/f'));
    const g = findDuplicateGroups(lock);
    expect(g).toHaveLength(1);
    expect(g[0].variants).toHaveLength(3);
  });
  it('8: external missing subPath — falls back to repo', () => {
    const lock = makeLock();
    addSkill(lock, 'codebuddy', 'f', { kind: 'external', repo: 'ext-skills', sha: 'h' });
    addSkill(lock, 'claude', 'f', ext('vercel-labs-skills', 'skills/f'));
    const g = findDuplicateGroups(lock);
    expect(g).toHaveLength(1);
  });
  it('9: single agent single skill — not reported', () => {
    const lock = makeLock();
    addSkill(lock, 'codebuddy', 'f', ext('ext-skills', 'skills/f'));
    expect(findDuplicateGroups(lock)).toEqual([]);
  });
  it('10: same agent same name two records — deduped, kept as one variant', () => {
    const lock = makeLock();
    addSkill(lock, 'codebuddy', 'f', ext('ext-skills', 'skills/f'));
    // second record with same sourceKey overwrites (same key in object)
    addSkill(lock, 'codebuddy', 'f', ext('ext-skills', 'skills/f'));
    // only 1 agent, 1 distinct source → not reported
    expect(findDuplicateGroups(lock)).toEqual([]);
  });
});
