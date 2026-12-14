import { loadConfig, saveConfig } from '../config.js';
import { log } from '../util/logger.js';

export async function repoSet(url: string): Promise<void> {
  const cfg = await loadConfig();
  cfg.extensionsRepoUrl = url;
  await saveConfig(cfg);
  log.success(`extensions repo URL → ${url}`);
}

export async function repoShow(): Promise<void> {
  const cfg = await loadConfig();
  console.log(cfg.extensionsRepoUrl);
}
