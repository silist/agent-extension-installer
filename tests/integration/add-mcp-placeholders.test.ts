import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import * as paths from '../../src/paths';
import { runAdd } from '../../src/commands/add';

vi.mock('@inquirer/prompts', () => ({
  input: vi.fn(async () => { throw new Error('should not prompt for MCP placeholder'); }),
  select: vi.fn(async () => { throw new Error('should not prompt for MCP placeholder'); }),
  checkbox: vi.fn(),
  confirm: vi.fn(),
  Separator: class {},
}));

describe('add: MCP placeholder carry-forward', () => {
  let upstreamContent: string;
  let installerHomeDir: string;
  let projectRoot: string;

  beforeEach(async () => {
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

    await fs.outputFile(path.join(upstreamContent, 'manifest.yaml'),
`version: 1
skills:
  bundled: {}
  external_repos_file: external-skills.yaml
commands: { groups: [] }
mcp: { servers_file: mcp/servers.json }
rules: { files: [] }
`);
    await fs.outputFile(path.join(upstreamContent, 'external-skills.yaml'), 'repos: []\n');
    await fs.outputJson(path.join(upstreamContent, 'mcp/servers.json'), {
      mcpServers: {
        docsmcp: { url: 'https://docsmcp.example', headers: { Authorization: 'Bearer <YOUR_TOKEN_HERE>' } },
      },
    });

    const git = simpleGit(upstreamContent);
    await git.init(['--initial-branch=master']);
    await git.addConfig('user.email', 'x@y'); await git.addConfig('user.name', 't');
    await git.addConfig('core.excludesFile', '/dev/null');
    await git.add('.').commit('init');

    await fs.outputJson(path.join(installerHomeDir, 'config.json'), { extensionsRepoUrl: upstreamContent });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.remove(upstreamContent); await fs.remove(installerHomeDir); await fs.remove(projectRoot);
  });

  it('does not re-prompt when every selected agent already has the server', async () => {
    await fs.outputJson(path.join(projectRoot, '.codebuddy/mcp.json'), {
      mcpServers: { docsmcp: { url: 'https://docsmcp.example', headers: { Authorization: 'Bearer already-configured' } } },
    });

    await runAdd({
      scope: 'project',
      agents: ['codebuddy'],
      projectRoot,
      selections: { mcpServers: ['docsmcp'] },
    });

    const mcp = await fs.readJson(path.join(projectRoot, '.codebuddy/mcp.json'));
    expect(mcp.mcpServers.docsmcp.headers.Authorization).toBe('Bearer already-configured');
  }, 60000);

  it('carries a token from an already-configured agent into a new agent without prompting', async () => {
    await fs.outputJson(path.join(projectRoot, '.codebuddy/mcp.json'), {
      mcpServers: { docsmcp: { url: 'https://docsmcp.example', headers: { Authorization: 'Bearer already-configured' } } },
    });

    await runAdd({
      scope: 'project',
      agents: ['codebuddy', 'cursor'],
      projectRoot,
      selections: { mcpServers: ['docsmcp'] },
    });

    const cb = await fs.readJson(path.join(projectRoot, '.codebuddy/mcp.json'));
    expect(cb.mcpServers.docsmcp.headers.Authorization).toBe('Bearer already-configured');

    const cursor = await fs.readJson(path.join(projectRoot, '.cursor/mcp.json'));
    expect(cursor.mcpServers.docsmcp.headers.Authorization).toBe('Bearer already-configured');
  }, 60000);
});
