import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import * as paths from '../../src/paths';
import { runAdd } from '../../src/commands/add';
import { runUpdate } from '../../src/commands/update';

describe('update: stale commands/rules/plugins removed upstream', () => {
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
    vi.spyOn(paths, 'lockPath').mockImplementation((scope) => {
      if (scope === 'global') return path.join(installerHomeDir, 'lock.json');
      return path.join(projectRoot, '.agent-extensions.lock');
    });

    const c = upstreamContent;
    await fs.outputFile(path.join(c, 'manifest.yaml'),
`version: 1
skills:
  bundled:
    workflow:
      code-review: { path: skills/workflow/code-review }
  external_repos_file: external-skills.yaml
commands: { groups: [obsidian, misc] }
plugins:
  a2a: { path: plugins/a2a }
mcp: { servers_file: mcp/servers.json }
rules: { files: [rules/r1.md, rules/r2.md] }
`);
    await fs.outputFile(path.join(c, 'external-skills.yaml'), 'repos: []\n');
    await fs.outputFile(path.join(c, 'skills/workflow/code-review/SKILL.md'), '---\nname: code-review\n---\n');
    await fs.outputFile(path.join(c, 'commands/obsidian/a.md'), 'A');
    await fs.outputFile(path.join(c, 'commands/misc/b.md'), 'B');
    await fs.outputFile(path.join(c, 'rules/r1.md'), 'r1-v1');
    await fs.outputFile(path.join(c, 'rules/r2.md'), 'r2-v1');
    await fs.outputJson(path.join(c, 'mcp/servers.json'), { mcpServers: {} });
    await fs.outputJson(path.join(c, 'plugins/a2a/plugin.json'), { name: 'a2a', version: '1.0.0' });

    const git = simpleGit(c);
    await git.init(['--initial-branch=master']);
    await git.addConfig('user.email', 'x@y'); await git.addConfig('user.name', 't');
    await git.addConfig('core.excludesFile', '/dev/null');
    await git.add('.').commit('init');

    await fs.outputJson(path.join(installerHomeDir, 'config.json'), { extensionsRepoUrl: upstreamContent });

    // Install command groups, rules, and a plugin into codebuddy.
    await runAdd({
      scope: 'project',
      agents: ['codebuddy'],
      projectRoot,
      selections: {
        bundled: [],
        externalPicks: [],
        commandGroups: ['obsidian', 'misc'],
        mcpServers: [],
        rulesFiles: ['rules/r1.md', 'rules/r2.md'],
        plugins: ['a2a'],
      },
    } as any);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.remove(upstreamContent); await fs.remove(installerHomeDir); await fs.remove(projectRoot);
  });

  it('removes commands/rules/plugins deleted upstream without crashing', async () => {
    // Remove obsidian command, r1 rule, and a2a plugin upstream; bump misc + r2 (changed).
    await fs.remove(path.join(upstreamContent, 'commands/obsidian'));
    await fs.remove(path.join(upstreamContent, 'rules/r1.md'));
    await fs.remove(path.join(upstreamContent, 'plugins/a2a'));
    await fs.outputFile(path.join(upstreamContent, 'commands/misc/b.md'), 'B-changed');
    await fs.outputFile(path.join(upstreamContent, 'rules/r2.md'), 'r2-v2');
    const g = simpleGit(upstreamContent);
    await g.add('.').commit('remove + bump');

    await runUpdate({ scope: 'project', projectRoot, yes: true });

    // removed upstream → gone from disk + lock
    expect(await fs.pathExists(path.join(projectRoot, '.codebuddy/commands/obsidian'))).toBe(false);
    expect(await fs.pathExists(path.join(projectRoot, '.codebuddy/rules/r1.md'))).toBe(false);
    expect(await fs.pathExists(path.join(projectRoot, '.codebuddy/plugins/a2a'))).toBe(false);
    // changed upstream → re-installed
    expect(await fs.readFile(path.join(projectRoot, '.codebuddy/commands/misc/b.md'), 'utf8')).toBe('B-changed');
    expect(await fs.readFile(path.join(projectRoot, '.codebuddy/rules/r2.md'), 'utf8')).toBe('r2-v2');

    const lock = await fs.readJson(path.join(projectRoot, '.agent-extensions.lock'));
    const e = lock.agents.codebuddy;
    expect(e.commands.obsidian).toBeUndefined();
    expect(e.commands.misc).toBeDefined();
    expect(e.rules['rules/r1.md']).toBeUndefined();
    expect(e.rules['rules/r2.md']).toBeDefined();
    expect(e.plugins?.a2a).toBeUndefined();
  }, 60000);
});
