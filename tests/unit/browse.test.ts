import { describe, it, expect } from 'vitest';
import { buildExternalSkillChoices } from '../../src/interactive/browse';
import type { ExternalRepo } from '../../src/types';
import type { ExternalSkillCandidate } from '../../src/content/external-clone';

const repo: ExternalRepo = {
  name: 'example-skills',
  url: 'https://example.com/skills.git',
  skills_dir: 'skills/',
};

describe('external skill browser', () => {
  it('builds selectable choices from valid candidates', async () => {
    const candidates: ExternalSkillCandidate[] = [
      { name: 'pdf', subPath: 'skills/docs/pdf', group: 'docs' },
      { name: 'xlsx', subPath: 'skills/docs/xlsx', group: 'docs' },
    ];

    const result = await buildExternalSkillChoices(repo, candidates);

    expect(result.selectableCount).toBe(2);
    expect(result.choices).toHaveLength(3);
    expect(result.choices.slice(1)).toEqual([
      { name: 'pdf', value: 'skills/docs/pdf', description: undefined },
      { name: 'xlsx', value: 'skills/docs/xlsx', description: undefined },
    ]);
  });

  it('drops malformed candidates before prompting', async () => {
    const candidates = [
      { name: '', subPath: 'skills/blank-name', group: 'docs' },
      { name: 'missing-path', group: 'docs' },
    ] as unknown as ExternalSkillCandidate[];

    const result = await buildExternalSkillChoices(repo, candidates);

    expect(result.selectableCount).toBe(0);
    expect(result.choices).toEqual([]);
  });
});
