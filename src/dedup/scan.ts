import type { InstalledSkillRecord, LockFile } from '../types.js';
import type { SkillVariant, RawDuplicateGroup } from './types.js';

export function sourceKeyOf(rec: InstalledSkillRecord): string {
  if (rec.kind === 'bundled') return `bundled:${rec.sourcePath ?? ''}`;
  const repo = rec.repo ?? '';
  if (rec.subPath) return `external:${repo}:${rec.subPath}`;
  return `external:${repo}`;
}

export function sourceLabelOf(rec: InstalledSkillRecord): string {
  if (rec.kind === 'bundled') return `bundled · ${rec.sourcePath ?? ''}`;
  if (rec.subPath) return `external · ${rec.repo}/${rec.subPath}`;
  return `external · ${rec.repo ?? ''}`;
}

export function findDuplicateGroups(lock: LockFile): RawDuplicateGroup[] {
  // skillName -> SkillVariant[]
  const byName = new Map<string, SkillVariant[]>();

  for (const [agentId, entry] of Object.entries(lock.agents)) {
    for (const [name, record] of Object.entries(entry.skills)) {
      const variant: SkillVariant = {
        agentId,
        scope: entry.scope,
        root: entry.root,
        record,
        sourceKey: sourceKeyOf(record),
        sourceLabel: sourceLabelOf(record),
      };
      const arr = byName.get(name) ?? [];
      arr.push(variant);
      byName.set(name, arr);
    }
  }

  const groups: RawDuplicateGroup[] = [];
  for (const [skillName, variants] of byName) {
    const distinctSources = new Set(variants.map(v => v.sourceKey));
    if (distinctSources.size >= 2) {
      // sort variants by (sourceKey, agentId) for stable output
      variants.sort((a, b) =>
        a.sourceKey.localeCompare(b.sourceKey) || a.agentId.localeCompare(b.agentId),
      );
      groups.push({ skillName, variants });
    }
  }
  // sort groups by skillName for stable output
  groups.sort((a, b) => a.skillName.localeCompare(b.skillName));
  return groups;
}
