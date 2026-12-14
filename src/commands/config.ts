import { DEFAULT_SKILLS_ROOT, loadConfig, saveConfig } from '../config.js';
import { canonicalSkillsDir } from '../paths.js';
import { log } from '../util/logger.js';

const SKILLS_ROOT_KEYS = new Set(['skills-root', 'skillsRoot', 'skills-dir', 'skillsDir']);
const REPO_KEYS = new Set(['repo', 'extensions-repo-url', 'extensionsRepoUrl']);

export async function configShow(): Promise<void> {
  const cfg = await loadConfig();
  console.log(`extensionsRepoUrl: ${cfg.extensionsRepoUrl}`);
  console.log(`skillsRoot:        ${cfg.skillsRoot}`);
  console.log(`  global skills:   ${canonicalSkillsDir('global', undefined, cfg.skillsRoot)}`);
  console.log(`  project skills:  ${canonicalSkillsDir('project', '<project>', cfg.skillsRoot)}`);
}

export async function configSet(key: string, value: string): Promise<void> {
  const cfg = await loadConfig();
  if (SKILLS_ROOT_KEYS.has(key)) {
    const trimmed = value.trim();
    if (!trimmed) throw new Error('skills-root cannot be empty');
    cfg.skillsRoot = trimmed;
    await saveConfig(cfg);
    log.success(`skillsRoot → ${cfg.skillsRoot} (global: ${canonicalSkillsDir('global', undefined, cfg.skillsRoot)})`);
    log.info('Run `agent-ext update` to re-point existing installed skill symlinks.');
    return;
  }
  if (REPO_KEYS.has(key)) {
    const trimmed = value.trim();
    if (!trimmed) throw new Error('repo URL cannot be empty');
    cfg.extensionsRepoUrl = trimmed;
    await saveConfig(cfg);
    log.success(`extensionsRepoUrl → ${cfg.extensionsRepoUrl}`);
    return;
  }
  throw new Error(`Unknown config key "${key}". Supported keys: skills-root, repo`);
}

export async function configReset(key: string): Promise<void> {
  if (SKILLS_ROOT_KEYS.has(key)) {
    await configSet('skills-root', DEFAULT_SKILLS_ROOT);
    return;
  }
  throw new Error(`Unsupported reset key "${key}". Supported keys: skills-root`);
}
