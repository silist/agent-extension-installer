import path from 'node:path';
import fs from 'fs-extra';
import type { AgentLockEntry, InstalledSkillRecord } from '../types.js';
import { copyDir } from '../util/fsx.js';
import { contentRepoDir, externalDir } from '../paths.js';
import { ensureOwnedSkillsRoot, type SkillInstallOptions } from '../installers/skill.js';
import { reinstallSkill, applyRenameAfterInstall } from '../dedup/resolve.js';
import { log } from '../util/logger.js';

export interface MaterializeResult {
  brokeSymlink: boolean;
  previousTarget?: string;
  reinstalled: string[];
}

async function reinstallLockedSkill(
  name: string,
  rec: InstalledSkillRecord,
  skillsRoot: string,
  opts?: SkillInstallOptions,
): Promise<InstalledSkillRecord> {
  if (rec.renamedFrom) {
    const dest = path.join(skillsRoot, name);
    if (rec.kind === 'external' && rec.repo && rec.subPath != null) {
      const target = path.join(externalDir(rec.repo), rec.subPath);
      await fs.remove(dest);
      await copyDir(target, dest);
      await applyRenameAfterInstall(dest, name);
      return rec;
    }
    if (rec.kind === 'bundled' && rec.sourcePath) {
      const target = path.join(contentRepoDir(), rec.sourcePath);
      await fs.remove(dest);
      await copyDir(target, dest);
      await applyRenameAfterInstall(dest, name);
      return rec;
    }
  }
  const installed = await reinstallSkill(name, rec, skillsRoot, opts);
  if (rec.renamedFrom) {
    await applyRenameAfterInstall(path.join(skillsRoot, name), name);
    installed.renamedFrom = rec.renamedFrom;
  }
  return installed;
}

/**
 * If `skills/` is a symlink to another agent's skills dir, replace it with a
 * real directory and re-install every skill recorded in the lock.
 */
export async function materializeSkillsRoot(
  entry: AgentLockEntry,
  skillsRoot: string,
  projectRoot?: string,
  configuredSkillsRoot?: string,
): Promise<MaterializeResult> {
  const ensured = await ensureOwnedSkillsRoot(skillsRoot);
  if (!ensured.brokeSymlink) return { brokeSymlink: false, reinstalled: [] };

  const installOpts: SkillInstallOptions = {
    scope: entry.scope,
    projectRoot,
    skillsRoot: configuredSkillsRoot,
  };
  const reinstalled: string[] = [];
  for (const [name, rec] of Object.entries(entry.skills)) {
    try {
      await reinstallLockedSkill(name, rec, skillsRoot, installOpts);
      reinstalled.push(name);
    } catch (e) {
      // A skill source may be gone; reclaim should not abort the other skills.
      log.warn(`could not restore skill ${name}: ${(e as Error).message}`);
    }
  }
  log.warn(`broke skills symlink → ${ensured.previousTarget}; re-installed ${reinstalled.length} lock skills`);
  return { brokeSymlink: true, previousTarget: ensured.previousTarget, reinstalled };
}

export { reinstallLockedSkill };
