import path from 'node:path';
import fs from 'fs-extra';
import { copyDir } from '../util/fsx.js';
import { sha256OfDirectory } from '../util/sha.js';
import { contentRepoDir } from '../paths.js';
import type { AgentDescriptor, InstalledPluginRecord } from '../types.js';

/**
 * Marketplace name used for locally-installed plugins. CodeBuddy enables
 * plugins via `enabledPlugins["<name>@<marketplace>"] = true`. Plugins
 * dropped directly into the plugins dir use the "local" marketplace.
 */
export const LOCAL_MARKETPLACE = 'local';

export function enabledPluginKey(pluginName: string): string {
  return `${pluginName}@${LOCAL_MARKETPLACE}`;
}

/**
 * Enable (or disable) a plugin in an agent's settings.json by setting
 * enabledPlugins["<name>@local"]. Creates the file/section if missing.
 * Preserves all other settings.
 */
export async function setPluginEnabled(
  settingsFile: string,
  pluginName: string,
  enabled: boolean,
): Promise<void> {
  let settings: Record<string, unknown> = {};
  if (await fs.pathExists(settingsFile)) {
    try {
      settings = await fs.readJson(settingsFile);
    } catch {
      settings = {};
    }
  }
  const ep = (settings.enabledPlugins as Record<string, boolean>) ?? {};
  const key = enabledPluginKey(pluginName);
  if (enabled) {
    ep[key] = true;
  } else {
    delete ep[key];
  }
  settings.enabledPlugins = ep;
  await fs.outputJson(settingsFile, settings, { spaces: 2 });
}

/**
 * Install a plugin into an agent: copy the whole plugin tree into
 * <root>/<pluginsDir>/<name>/ and enable it in the agent's settings.json.
 */
export async function installPlugin(
  pluginName: string,
  sourcePath: string,
  agent: AgentDescriptor,
  root: string,
): Promise<InstalledPluginRecord> {
  if (!agent.supportsPlugins || !agent.pluginsDir) {
    throw new Error(`Agent ${agent.id} does not support plugins`);
  }
  const src = path.join(contentRepoDir(), sourcePath);
  const dest = path.join(root, agent.pluginsDir, pluginName);
  await copyDir(src, dest);

  if (agent.settingsPath) {
    await setPluginEnabled(path.join(root, agent.settingsPath), pluginName, true);
  }

  const sha = await sha256OfDirectory(src);
  return { sourcePath, sha };
}
