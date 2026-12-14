import type { Scope, InstalledSkillRecord } from '../types.js';

export interface SkillVariant {
  agentId: string;
  scope: Scope;
  root: string;
  record: InstalledSkillRecord;
  sourceKey: string;
  sourceLabel: string;
}

export interface RawDuplicateGroup {
  skillName: string;
  variants: SkillVariant[];
}

export interface EnrichedVariant extends SkillVariant {
  description?: string;
  commitSha: string;
  commitTime: string;
}

export interface DuplicateGroup {
  skillName: string;
  variants: EnrichedVariant[];
}
