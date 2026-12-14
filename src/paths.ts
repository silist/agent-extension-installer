import os from 'node:os';
import path from 'node:path';
import type { Scope } from './types.js';

export function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function installerHome(): string {
  return path.join(os.homedir(), '.agent-extension-installer');
}

export function externalDir(repoName: string): string {
  return path.join(installerHome(), 'external', repoName);
}

export function contentRepoDir(): string {
  return path.join(installerHome(), 'agent-extensions');
}

export function canonicalSkillsDir(
  scope: Scope = 'global',
  projectRoot?: string,
  skillsRoot = '.agents',
): string {
  const raw = skillsRoot.trim() || '.agents';
  if (raw === '~' || raw.startsWith('~/') || path.isAbsolute(raw)) {
    return expandHome(raw);
  }
  if (scope === 'global') return path.join(os.homedir(), raw, 'skills');
  if (!projectRoot) throw new Error('projectRoot required for project scope');
  return path.join(projectRoot, raw, 'skills');
}

export function lockPath(scope: Scope, projectRoot?: string): string {
  if (scope === 'global') return path.join(installerHome(), 'lock.json');
  if (!projectRoot) throw new Error('projectRoot required for project scope');
  return path.join(projectRoot, '.agent-extensions.lock');
}

export function configPath(): string {
  return path.join(installerHome(), 'config.json');
}
