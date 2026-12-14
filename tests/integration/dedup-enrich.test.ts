import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { enrichGroup } from '../../src/dedup/enrich';
import type { RawDuplicateGroup } from '../../src/dedup/types';
import type { InstalledSkillRecord } from '../../src/types';

describe('enrichGroup', () => {
  let tmp: string;
  beforeAll(async () => { tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'enrich-')); });
  afterAll(async () => { await fs.remove(tmp); });

  it('reads description from SKILL.md and passes through headCommit', async () => {
    const skillDir = path.join(tmp, 'skills/find-skills');
    await fs.outputFile(path.join(skillDir, 'SKILL.md'),
      '---\nname: find-skills\ndescription: Discover skills.\n---\n\n# Body\n');

    const rec: InstalledSkillRecord = { kind: 'external', repo: 'ext-skills', subPath: 'skills/find-skills', sha: 'h' };
    const raw: RawDuplicateGroup = {
      skillName: 'find-skills',
      variants: [{
        agentId: 'codebuddy', scope: 'global', root: tmp,
        record: rec, sourceKey: 'external:ext-skills:skills/find-skills',
        sourceLabel: 'external · ext-skills/skills/find-skills',
      }],
    };
    const deps = {
      headCommit: async () => ({ sha: 'abcd1234', time: '2026-07-15T10:30:00Z' }),
    };
    const g = await enrichGroup(raw, deps);
    expect(g.variants[0].description).toBe('Discover skills.');
    expect(g.variants[0].commitSha).toBe('abcd1234');
    expect(g.variants[0].commitTime).toBe('2026-07-15T10:30:00Z');
  });

  it('description undefined when SKILL.md missing', async () => {
    const rec: InstalledSkillRecord = { kind: 'bundled', sourcePath: 'skills/x', sha: 'h' };
    const raw: RawDuplicateGroup = {
      skillName: 'x',
      variants: [{
        agentId: 'claude', scope: 'global', root: tmp,
        record: rec, sourceKey: 'bundled:skills/x',
        sourceLabel: 'bundled · skills/x',
      }],
    };
    const g = await enrichGroup(raw, { headCommit: async () => ({ sha: '', time: '' }) });
    expect(g.variants[0].description).toBeUndefined();
  });

  it('sorts variants newest-first by commitTime', async () => {
    const rec: InstalledSkillRecord = { kind: 'bundled', sourcePath: 'p', sha: 'h' };
    const raw: RawDuplicateGroup = {
      skillName: 'x',
      variants: [
        { agentId: 'a', scope: 'global', root: tmp, record: rec, sourceKey: 'k1', sourceLabel: 'l1' },
        { agentId: 'b', scope: 'global', root: tmp, record: rec, sourceKey: 'k2', sourceLabel: 'l2' },
      ],
    };
    let i = 0;
    const times = ['2026-07-10T00:00:00Z', '2026-07-20T00:00:00Z'];
    const g = await enrichGroup(raw, {
      headCommit: async () => ({ sha: 's' + i, time: times[i++] }),
    });
    expect(g.variants[0].agentId).toBe('b'); // newer first
    expect(g.variants[1].agentId).toBe('a');
  });
});
