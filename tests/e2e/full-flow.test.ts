import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import * as paths from '../../src/paths';
import { runAdd } from '../../src/commands/add';
import { runUpdate } from '../../src/commands/update';
import { removeSkill, removePlugin } from '../../src/commands/remove';
import { sha256OfString } from '../../src/util/sha';

describe('end-to-end: add → update → remove', () => {
  let upstreamContent: string;
  let installerHomeDir: string;
  let projectRoot: string;

  beforeAll(async () => {
    upstreamContent = await fs.mkdtemp(path.join(os.tmpdir(), 'content-'));
    installerHomeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inh-'));
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'proj-'));

    vi.spyOn(paths, 'installerHome').mockReturnValue(installerHomeDir);
    vi.spyOn(paths, 'contentRepoDir').mockReturnValue(path.join(installerHomeDir, 'agent-extensions'));
    vi.spyOn(paths, 'externalDir').mockImplementation((n) => path.join(installerHomeDir, 'external', n));
    vi.spyOn(paths, 'configPath').mockReturnValue(path.join(installerHomeDir, 'config.json'));
    vi.spyOn(paths, 'lockPath').mockImplementation((scope, _pr) => {
      if (scope === 'global') return path.join(installerHomeDir, 'lock.json');
      // Always use test's projectRoot for project scope
      return path.join(projectRoot, '.agent-extensions.lock');
    });

    // Build minimal upstream content repo
    const c = upstreamContent;
    await fs.outputFile(path.join(c, 'manifest.yaml'),
`version: 1
skills:
  bundled:
    workflow:
      code-review: { path: skills/workflow/code-review }
  external_repos_file: external-skills.yaml
commands: { groups: [obsidian] }
plugins:
  a2a: { path: plugins/a2a }
mcp: { servers_file: mcp/servers.json }
rules: { files: [rules/agent-extensions-rules.md] }
`);
    await fs.outputFile(path.join(c, 'external-skills.yaml'), 'repos: []\n');
    await fs.outputFile(path.join(c, 'skills/workflow/code-review/SKILL.md'), '---\nname: code-review\nv: 1\n---\n');
    await fs.outputFile(path.join(c, 'commands/obsidian/a.txt'), 'A');
    await fs.outputJson(path.join(c, 'mcp/servers.json'),
      { mcpServers: { docsmcp: { url: 'http://x', headers: { A: 'B' } } } });
    await fs.outputFile(path.join(c, 'rules/agent-extensions-rules.md'), 'rules-v1');
    // a fake plugin
    await fs.outputJson(path.join(c, 'plugins/a2a/plugin.json'), { name: 'a2a', version: '1.0.0' });
    await fs.outputJson(path.join(c, 'plugins/a2a/hooks/hooks.json'), { hooks: {} });
    await fs.outputFile(path.join(c, 'plugins/a2a/hooks/run.py'), 'print(1)');

    const git = simpleGit(c);
    await git.init(['--initial-branch=master']);
    await git.addConfig('user.email', 'x@y'); await git.addConfig('user.name', 't');
    await git.addConfig('core.excludesFile', '/dev/null');
    await git.add('.').commit('init');

    // Point installer at this upstream
    await fs.outputJson(path.join(installerHomeDir, 'config.json'),
      { extensionsRepoUrl: upstreamContent });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.remove(upstreamContent); await fs.remove(installerHomeDir); await fs.remove(projectRoot);
  });

  it('add installs into project codebuddy + codex', async () => {
    await runAdd({
      scope: 'project',
      agents: ['codebuddy', 'codex'],
      projectRoot,
      selections: {
        bundled: ['workflow/code-review'],
        externalPicks: [],
        commandGroups: ['obsidian'],
        mcpServers: ['docsmcp'],
        rulesFiles: ['rules/agent-extensions-rules.md'],
        plugins: ['a2a'],
      },
    } as any);

    expect(await fs.pathExists(path.join(projectRoot, '.codebuddy/skills/code-review/SKILL.md'))).toBe(true);
    expect(await fs.pathExists(path.join(projectRoot, '.codebuddy/commands/obsidian/a.txt'))).toBe(true);
    expect(await fs.pathExists(path.join(projectRoot, '.codebuddy/rules/agent-extensions-rules.md'))).toBe(true);
    const cbMcp = await fs.readJson(path.join(projectRoot, '.codebuddy/mcp.json'));
    expect(cbMcp.mcpServers.docsmcp.url).toBe('http://x');
    const codexToml = await fs.readFile(path.join(projectRoot, '.codex/config.toml'), 'utf8');
    expect(codexToml).toContain('[mcp_servers.docsmcp]');

    // Plugin: tree copied + enabled in settings.json (codebuddy only)
    expect(await fs.pathExists(path.join(projectRoot, '.codebuddy/plugins/a2a/plugin.json'))).toBe(true);
    const cbSettings = await fs.readJson(path.join(projectRoot, '.codebuddy/settings.json'));
    expect(cbSettings.enabledPlugins['a2a@local']).toBe(true);
    // codex has no plugin support → no plugin dir
    expect(await fs.pathExists(path.join(projectRoot, '.codex/plugins/a2a'))).toBe(false);
  }, 60000);

  it('update picks up upstream change', async () => {
    // bump upstream rules + skill + plugin
    await fs.outputFile(path.join(upstreamContent, 'rules/agent-extensions-rules.md'), 'rules-v2');
    await fs.outputFile(path.join(upstreamContent, 'skills/workflow/code-review/SKILL.md'), '---\nname: code-review\nv: 2\n---\n');
    await fs.outputFile(path.join(upstreamContent, 'plugins/a2a/hooks/run.py'), 'print(2)');
    const g = simpleGit(upstreamContent);
    await g.add('.').commit('bump');

    await runUpdate({ scope: 'project', projectRoot });
    expect(await fs.readFile(path.join(projectRoot, '.codebuddy/rules/agent-extensions-rules.md'), 'utf8')).toBe('rules-v2');
    expect(await fs.readFile(path.join(projectRoot, '.codebuddy/skills/code-review/SKILL.md'), 'utf8')).toContain('v: 2');
    expect(await fs.readFile(path.join(projectRoot, '.codebuddy/plugins/a2a/hooks/run.py'), 'utf8')).toBe('print(2)');
  }, 60000);

  it('update keeps an installed mcp server when upstream needs credentials we lack (no placeholder prompt)', async () => {
    // Upstream changes the already-installed docsmcp server and adds a token placeholder
    await fs.outputJson(path.join(upstreamContent, 'mcp/servers.json'),
      { mcpServers: { docsmcp: { url: 'http://x2', headers: { A: 'B', Token: '<YOUR_TOKEN_HERE>' } } } });
    const g = simpleGit(upstreamContent);
    await g.add('.').commit('bump-docsmcp');

    // Must not hang on a placeholder prompt. The url change would normally be applied,
    // but this server's new Token has no local value to carry forward, so update falls
    // back to keeping the local config instead of asking for a credential it already has.
    await runUpdate({ scope: 'project', projectRoot });

    // local config untouched
    const cbMcp = await fs.readJson(path.join(projectRoot, '.codebuddy/mcp.json'));
    expect(cbMcp.mcpServers.docsmcp).toEqual({ url: 'http://x', headers: { A: 'B' } });

    // lock SHA converges to the new upstream SHA → next update is a no-op
    const contentServers = await fs.readJson(path.join(upstreamContent, 'mcp/servers.json'));
    const contentSha = sha256OfString(JSON.stringify(contentServers.mcpServers.docsmcp));
    const lock = await fs.readJson(path.join(projectRoot, '.agent-extensions.lock'));
    expect(lock.agents.codebuddy.mcp.docsmcp.sha).toBe(contentSha);

    await runUpdate({ scope: 'project', projectRoot });
  }, 60000);

  it('remove deletes target and lock entry', async () => {
    await removeSkill('code-review', { scope: 'project', projectRoot });
    expect(await fs.pathExists(path.join(projectRoot, '.codebuddy/skills/code-review'))).toBe(false);
    const lock = await fs.readJson(path.join(projectRoot, '.agent-extensions.lock'));
    expect(lock.agents.codebuddy.skills['code-review']).toBeUndefined();
  });

  it('remove plugin deletes tree, disables in settings, clears lock', async () => {
    await removePlugin('a2a', { scope: 'project', projectRoot });
    expect(await fs.pathExists(path.join(projectRoot, '.codebuddy/plugins/a2a'))).toBe(false);
    const settings = await fs.readJson(path.join(projectRoot, '.codebuddy/settings.json'));
    expect(settings.enabledPlugins['a2a@local']).toBeUndefined();
    const lock = await fs.readJson(path.join(projectRoot, '.agent-extensions.lock'));
    expect(lock.agents.codebuddy.plugins?.['a2a']).toBeUndefined();
  });

  it('add installs Antigravity CLI extensions into the official .agents layout', async () => {
    // Drop the placeholder added by the previous test so add needs no prompt.
    await fs.outputJson(path.join(upstreamContent, 'mcp/servers.json'),
      { mcpServers: { docsmcp: { url: 'http://x', headers: { A: 'B' } } } });
    await simpleGit(upstreamContent).add('.').commit('clear-placeholder');

    await runAdd({
      scope: 'project',
      agents: ['antigravity-cli'],
      projectRoot,
      selections: {
        bundled: ['workflow/code-review'],
        externalPicks: [],
        commandGroups: ['obsidian'],
        mcpServers: ['docsmcp'],
        rulesFiles: ['rules/agent-extensions-rules.md'],
        plugins: ['a2a'],
      },
    } as any);

    const agy = path.join(projectRoot, '.agents');
    expect(await fs.pathExists(path.join(agy, 'skills/code-review/SKILL.md'))).toBe(true);
    expect(await fs.pathExists(path.join(agy, 'rules/agent-extensions-rules.md'))).toBe(true);
    expect((await fs.readJson(path.join(agy, 'mcp_config.json'))).mcpServers.docsmcp.url).toBe('http://x');
    expect(await fs.pathExists(path.join(agy, 'plugins/a2a/plugin.json'))).toBe(true);
    // agy auto-discovers plugins and generates slash commands from skills:
    expect(await fs.pathExists(path.join(agy, 'settings.json'))).toBe(false);
    expect(await fs.pathExists(path.join(agy, 'commands'))).toBe(false);
  }, 60000);
});
