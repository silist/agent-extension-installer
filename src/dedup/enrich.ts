import path from 'node:path';
import { readSkillDescription } from '../util/frontmatter.js';
import type { RawDuplicateGroup, SkillVariant } from './types.js';
import type { EnrichedVariant, DuplicateGroup } from './types.js';

export interface EnrichDeps {
  headCommit: (v: SkillVariant) => Promise<{ sha: string; time: string }>;
}

export async function enrichGroup(g: RawDuplicateGroup, deps: EnrichDeps): Promise<DuplicateGroup> {
  const variants: EnrichedVariant[] = [];
  for (const v of g.variants) {
    const skillMd = path.join(v.root, 'skills', g.skillName, 'SKILL.md');
    const description = await readSkillDescription(skillMd);
    const { sha, time } = await deps.headCommit(v);
    variants.push({ ...v, description, commitSha: sha, commitTime: time });
  }
  // newest-first
  variants.sort((a, b) => b.commitTime.localeCompare(a.commitTime));
  return { skillName: g.skillName, variants };
}
