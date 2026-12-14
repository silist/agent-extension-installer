import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import * as paths from '../../src/paths';
import { installPlugin, setPluginEnabled, enabledPluginKey } from '../../src/installers/plugin';
import { getAgent } from '../../src/agents/registry';

describe('plugin installer', () => {
  let workdir: string;
  let home: string;
  beforeAll(async () => {
    workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'work-'));
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'home-'));
    vi.spyOn(paths, 'contentRepoDir').mockReturnValue(path.join(home, 'agent-extensions'));
    // Build a fake plugin tree in the content repo
    const pluginSrc = path.join(home, 'agent-extensions/plugins/a2a');
    await fs.outputJson(path.join(pluginSrc, 'plugin.json'), { name: 'a2a', version: '1.0.0' });
    await fs.outputJson(path.join(pluginSrc, 'hooks/hooks.json'), { hooks: {} });
    await fs.outputFile(path.join(pluginSrc, 'hooks/a2a/inject.py'), 'print("hi")');
    await fs.outputFile(path.join(pluginSrc, 'commands/a2a/list.md'), '# list');
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.remove(workdir); await fs.remove(home);
  });

  it('copies the plugin tree and enables it in settings.json', async () => {
    const agent = getAgent('codebuddy');
    const root = path.join(workdir, '.codebuddy');
    const rec = await installPlugin('a2a', 'plugins/a2a', agent, root);

    // Tree copied
    expect(await fs.pathExists(path.join(root, 'plugins/a2a/plugin.json'))).toBe(true);
    expect(await fs.pathExists(path.join(root, 'plugins/a2a/hooks/a2a/inject.py'))).toBe(true);
    expect(await fs.pathExists(path.join(root, 'plugins/a2a/commands/a2a/list.md'))).toBe(true);

    // Enabled in settings.json
    const settings = await fs.readJson(path.join(root, 'settings.json'));
    expect(settings.enabledPlugins[enabledPluginKey('a2a')]).toBe(true);

    // Record has a sha
    expect(rec.sha).toMatch(/^[0-9a-f]{64}$/);
    expect(rec.sourcePath).toBe('plugins/a2a');
  });

  it('preserves existing settings when enabling a plugin', async () => {
    const settingsFile = path.join(workdir, 'preserve/settings.json');
    await fs.outputJson(settingsFile, { model: 'foo', enabledPlugins: { 'other@local': true } });
    await setPluginEnabled(settingsFile, 'a2a', true);
    const s = await fs.readJson(settingsFile);
    expect(s.model).toBe('foo');
    expect(s.enabledPlugins['other@local']).toBe(true);
    expect(s.enabledPlugins['a2a@local']).toBe(true);
  });

  it('disables a plugin without touching other settings', async () => {
    const settingsFile = path.join(workdir, 'disable/settings.json');
    await fs.outputJson(settingsFile, { enabledPlugins: { 'a2a@local': true, 'keep@local': true } });
    await setPluginEnabled(settingsFile, 'a2a', false);
    const s = await fs.readJson(settingsFile);
    expect(s.enabledPlugins['a2a@local']).toBeUndefined();
    expect(s.enabledPlugins['keep@local']).toBe(true);
  });

  it('refuses to install a plugin for an agent without plugin support', async () => {
    const agent = getAgent('cursor'); // no supportsPlugins
    const root = path.join(workdir, '.cursor');
    await expect(installPlugin('a2a', 'plugins/a2a', agent, root)).rejects.toThrow(/does not support plugins/);
  });

  it('installs a plugin into claude like codebuddy', async () => {
    const agent = getAgent('claude');
    const root = path.join(workdir, '.claude');
    const rec = await installPlugin('a2a', 'plugins/a2a', agent, root);

    expect(await fs.pathExists(path.join(root, 'plugins/a2a/plugin.json'))).toBe(true);
    const settings = await fs.readJson(path.join(root, 'settings.json'));
    expect(settings.enabledPlugins[enabledPluginKey('a2a')]).toBe(true);
    expect(rec.sha).toMatch(/^[0-9a-f]{64}$/);
  });
});
