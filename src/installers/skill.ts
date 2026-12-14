import path from 'node:path';
import fs from 'fs-extra';
import { copyDir, symlink } from '../util/fsx.js';
import { sha256OfDirectory } from '../util/sha.js';
import { externalDir, contentRepoDir, canonicalSkillsDir } from '../paths.js';
import type { InstalledSkillRecord, Scope } from '../types.js';
import { assertSkillMdName } from '../util/names.js';

export interface SkillsRootEnsureResult {
  brokeSymlink: boolean;
  previousTarget?: string;
}

export interface SkillInstallOptions {
  scope?: Scope;
  projectRoot?: string;
  skillsRoot?: string;
  canonicalRoot?: string;
}

function resolveCanonicalRoot(opts?: SkillInstallOptions): string {
  if (opts?.canonicalRoot) return opts.canonicalRoot;
  return canonicalSkillsDir(opts?.scope ?? 'global', opts?.projectRoot, opts?.skillsRoot);
}

async function linkToCanonical(canonicalDest: string, agentDest: string): Promise<void> {
  if (path.resolve(canonicalDest) === path.resolve(agentDest)) return;
  await symlink(canonicalDest, agentDest);
}

/**
 * Returns true if `linkPath` is already a symlink pointing to `expectedTarget`,
 * or if `linkPath` and `expectedTarget` are the exact same path and it exists.
 */
export async function isSymlinkTo(linkPath: string, expectedTarget: string): Promise<boolean> {
  if (path.resolve(linkPath) === path.resolve(expectedTarget)) {
    return fs.pathExists(linkPath);
  }
  try {
    const st = await fs.lstat(linkPath);
    if (!st.isSymbolicLink()) return false;
    const raw = await fs.readlink(linkPath);
    const resolved = path.resolve(path.dirname(linkPath), raw);
    return resolved === path.resolve(expectedTarget);
  } catch {
    return false;
  }
}

/**
 * Make sure `skillsRoot` is a real directory owned by this agent.
 * If it is a symlink (e.g. ~/.cursor/skills → ~/.codebuddy/skills), replace
 * the link with an empty directory — never follow/delete the target.
 */
export async function ensureOwnedSkillsRoot(skillsRoot: string): Promise<SkillsRootEnsureResult> {
  try {
    const st = await fs.lstat(skillsRoot);
    if (st.isSymbolicLink()) {
      const previousTarget = await fs.readlink(skillsRoot);
      await fs.remove(skillsRoot);
      await fs.ensureDir(skillsRoot);
      return { brokeSymlink: true, previousTarget };
    }
    if (!st.isDirectory()) {
      throw new Error(`skills root is not a directory: ${skillsRoot}`);
    }
    return { brokeSymlink: false };
  } catch (e: unknown) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      await fs.ensureDir(skillsRoot);
      return { brokeSymlink: false };
    }
    throw e;
  }
}

export async function installBundledSkill(
  skillName: string,
  sourcePath: string,
  targetSkillsRoot: string,
  opts?: SkillInstallOptions,
): Promise<InstalledSkillRecord> {
  const src = path.join(contentRepoDir(), sourcePath);
  await assertSkillMdName(path.join(src, 'SKILL.md'), skillName);
  const canonicalDest = path.join(resolveCanonicalRoot(opts), skillName);
  await copyDir(src, canonicalDest);
  await linkToCanonical(canonicalDest, path.join(targetSkillsRoot, skillName));
  const sha = await sha256OfDirectory(src);
  return { kind: 'bundled', sourcePath, linkTarget: canonicalDest, sha };
}

export async function installExternalSkill(
  skillName: string,
  repoName: string,
  subPath: string,
  repoCommit: string,
  targetSkillsRoot: string,
  opts?: SkillInstallOptions,
): Promise<InstalledSkillRecord> {
  const target = path.join(externalDir(repoName), subPath);
  if (!(await fs.pathExists(target))) {
    throw new Error(`External skill source not found: ${target}`);
  }
  await assertSkillMdName(path.join(target, 'SKILL.md'), skillName);
  const canonicalDest = path.join(resolveCanonicalRoot(opts), skillName);
  await symlink(target, canonicalDest);
  await linkToCanonical(canonicalDest, path.join(targetSkillsRoot, skillName));
  const sha = await sha256OfDirectory(target);
  return { kind: 'external', repo: repoName, repoCommit, subPath, linkTarget: canonicalDest, sha };
}
