import path from 'node:path';
import fs from 'fs-extra';
import {
  installBundledSkill, installExternalSkill, type SkillInstallOptions,
} from '../installers/skill.js';
import { copyDir } from '../util/fsx.js';
import { updateSkillNameField } from './skill-md.js';
import type { InstalledSkillRecord } from '../types.js';

/**
 * Remove the existing install at <targetSkillsRoot>/<name> and re-install
 * from the canonical source record.
 */
export async function reinstallSkill(
  name: string,
  canonical: InstalledSkillRecord,
  targetSkillsRoot: string,
  opts?: SkillInstallOptions,
): Promise<InstalledSkillRecord> {
  const dest = path.join(targetSkillsRoot, name);
  if (!canonical.linkTarget || path.resolve(dest) !== path.resolve(canonical.linkTarget)) {
    await fs.remove(dest);
  }
  if (canonical.kind === 'bundled') {
    return installBundledSkill(name, canonical.sourcePath!, targetSkillsRoot, opts);
  }
  return installExternalSkill(
    name, canonical.repo!, canonical.subPath!, canonical.repoCommit!, targetSkillsRoot, opts,
  );
}

/**
 * Update the `name:` field in SKILL.md to newName. Returns true if the
 * field was found and replaced, false otherwise.
 */
export async function applyRenameAfterInstall(
  skillDir: string,
  newName: string,
): Promise<boolean> {
  const skillMd = path.join(skillDir, 'SKILL.md');
  if (!(await fs.pathExists(skillMd))) return false;
  const text = await fs.readFile(skillMd, 'utf8');
  const updated = updateSkillNameField(text, newName);
  if (updated !== text) {
    await fs.writeFile(skillMd, updated);
    return true;
  }
  return false;
}

/**
 * Rename a skill directory and update its SKILL.md name field.
 * - symlink (or has linkTarget): remove symlink, copyDir from target (so the
 *   shared canonical store / external cache is not polluted when rewriting SKILL.md)
 * - regular dir without linkTarget: fs.rename
 * Returns true if SKILL.md name was updated, false if no name field found.
 */
export async function renameSkill(
  root: string,
  oldName: string,
  newName: string,
  record: InstalledSkillRecord,
): Promise<boolean> {
  const oldDir = path.join(root, 'skills', oldName);
  const newDir = path.join(root, 'skills', newName);

  const st = await fs.lstat(oldDir);
  if (st.isSymbolicLink() || record.linkTarget) {
    const copySource = record.linkTarget && (await fs.pathExists(record.linkTarget))
      ? record.linkTarget
      : await fs.realpath(oldDir);
    if (path.resolve(oldDir) !== path.resolve(copySource)) {
      await fs.remove(oldDir);
    }
    await copyDir(copySource, newDir);
  } else {
    await fs.rename(oldDir, newDir);
  }

  return applyRenameAfterInstall(newDir, newName);
}
