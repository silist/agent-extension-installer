import { describe, it, expect } from 'vitest';
import { unmanagedNames, isSkippedName, defaultExtraSkillRoots } from '../../src/reclaim/scan';

describe('unmanagedNames', () => {
  it('returns disk entries not in the lock and not skipped', () => {
    const disk = ['os-code', 'IDESkills', 'README.md', '.git', 'component-skills'];
    expect(unmanagedNames(disk, ['os-code'])).toEqual(['IDESkills', 'component-skills']);
  });
  it('skips dotfiles and known junk', () => {
    expect(isSkippedName('.history')).toBe(true);
    expect(isSkippedName('__MACOSX')).toBe(true);
    expect(isSkippedName('os-code')).toBe(false);
  });
  it('does not empty ~/.agents/skills by default (managed canonical store)', () => {
    expect(defaultExtraSkillRoots('/home/u')).toEqual([]);
  });
});
