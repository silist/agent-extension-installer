import fs from 'fs-extra';
import { configPath, installerHome } from './paths.js';

export interface InstallerConfig {
  extensionsRepoUrl: string;
  /**
   * Canonical shared skills root (default: ".agents").
   * - Relative name (e.g. ".agents", ".agent"): resolves to `~/<name>/skills` (global)
   *   or `<project>/<name>/skills` (project).
   * - Absolute or `~/` path (e.g. "~/.my-skills"): used directly as the skills directory.
   */
  skillsRoot?: string;
}

export const DEFAULT_REPO_URL = 'git@github.com:silist/agent-extensions.git';
export const DEFAULT_SKILLS_ROOT = '.agents';

export async function loadConfig(): Promise<Required<InstallerConfig>> {
  const p = configPath();
  if (!(await fs.pathExists(p))) {
    return { extensionsRepoUrl: DEFAULT_REPO_URL, skillsRoot: DEFAULT_SKILLS_ROOT };
  }
  const raw = (await fs.readJson(p)) as Partial<InstallerConfig>;
  return {
    extensionsRepoUrl: raw.extensionsRepoUrl || DEFAULT_REPO_URL,
    skillsRoot: raw.skillsRoot?.trim() || DEFAULT_SKILLS_ROOT,
  };
}

export async function saveConfig(c: InstallerConfig): Promise<void> {
  await fs.ensureDir(installerHome());
  await fs.writeJson(configPath(), {
    extensionsRepoUrl: c.extensionsRepoUrl || DEFAULT_REPO_URL,
    skillsRoot: c.skillsRoot?.trim() || DEFAULT_SKILLS_ROOT,
  }, { spaces: 2 });
}
