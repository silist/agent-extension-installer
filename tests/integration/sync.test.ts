import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import * as paths from '../../src/paths';
import { runAdd } from '../../src/commands/add';
import { runSync } from '../../src/commands/sync';

describe('sync: codebuddy → claude', () => {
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
commands: { groups: [obsidian] }
mcp: { servers_file: mcp/servers.json }
rules: { files: [rules/agent-extensions-rules.md] }
`);
    await fs.outputFile(path.join(c, 'external-skills.yaml'), 'repos: []\n');
    await fs.outputFile(path.join(c, 'skills/workflow/code-review/SKILL.md'), '---\nname: code-review\n---\nbody');
    await fs.outputFile(path.join(c, 'rules/agent-extensions-rules.md'), 'rules-v1');
    await fs.outputJson(path.join(c, 'mcp/servers.json'),
      { mcpServers: { docsmcp: { url: 'http://x', headers: { A: 'B' } } } });

    const git = simpleGit(c);
    await git.init(['--initial-branch=master']);
    await git.addConfig('user.email', 'x@y'); await git.addConfig('user.name', 't');
    await git.addConfig('core.excludesFile', '/dev/null');
    await git.add('.').commit('init');

    await fs.outputJson(path.join(installerHomeDir, 'config.json'), { extensionsRepoUrl: upstreamContent });

    // Install into the source agent (codebuddy) via add.
    await runAdd({
      scope: 'project',
      agents: ['codebuddy'],
      projectRoot,
      selections: {
        bundled: ['workflow/code-review'],
        externalPicks: [],
        commandGroups: [],
        mcpServers: ['docsmcp'],
        rulesFiles: ['rules/agent-extensions-rules.md'],
      },
    } as any);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.remove(upstreamContent); await fs.remove(installerHomeDir); await fs.remove(projectRoot);
  });

  it('syncs skills/rules/mcp from codebuddy to claude', async () => {
    await runSync({
      from: 'codebuddy',
      to: 'claude',
      scope: 'project',
      types: ['skill', 'mcp', 'rules', 'plugin'],
      projectRoot,
    });

    // skill copied
    expect(await fs.pathExists(path.join(projectRoot, '.claude/skills/code-review/SKILL.md'))).toBe(true);
    // rules copied
    expect(await fs.readFile(path.join(projectRoot, '.claude/rules/agent-extensions-rules.md'), 'utf8')).toBe('rules-v1');
    // mcp merged into claude's .claude.json (same config form as claude code)
    const cfg = await fs.readJson(path.join(projectRoot, '.claude/.claude.json'));
    expect(cfg.mcpServers.docsmcp).toBeDefined();
    // claude has no plugin support → plugin sync skipped
    expect(await fs.pathExists(path.join(projectRoot, '.claude/plugins'))).toBe(false);

    // lock reflects the synced tools
    const lock = await fs.readJson(path.join(projectRoot, '.agent-extensions.lock'));
    const entry = lock.agents.claude;
    expect(entry).toBeDefined();
    expect(entry.skills['code-review']).toBeDefined();
    // bundled provenance is preserved so a later `update` can track the copy
    expect(entry.skills['code-review'].sourcePath).toBe('skills/workflow/code-review');
    expect(entry.rules['rules/agent-extensions-rules.md']).toBeDefined();
    expect(entry.mcp.docsmcp).toBeDefined();
    expect(entry.plugins).toBeUndefined();
  }, 60000);

  it('refuses same source and target', async () => {
    await expect(runSync({ from: 'codebuddy', to: 'codebuddy', scope: 'project', types: ['skill'], projectRoot }))
      .resolves.toBeUndefined();
  });
});
