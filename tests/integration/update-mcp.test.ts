import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import * as paths from '../../src/paths';
import { runAdd } from '../../src/commands/add';
import { runUpdate } from '../../src/commands/update';
import { sha256OfString } from '../../src/util/sha';

// Placeholder values are harvested from the installed config, so update must never
// prompt. Making any prompt throw turns "did not hang" into an assertion.
vi.mock('@inquirer/prompts', () => ({
  input: vi.fn(async () => { throw new Error('should not prompt during update'); }),
  select: vi.fn(async () => { throw new Error('should not prompt during update'); }),
  checkbox: vi.fn(),
  confirm: vi.fn(),
  Separator: class {},
}));

const TOKEN = 'ac-token-real-value';
/** The config the user already has on disk (token already substituted). */
const installed = (url: string) => ({ url, headers: { 'X-Ac-Token': TOKEN } });
/** The content-repo template for the same server. */
const upstream = (url: string, extraHeaders: Record<string, string> = {}) => ({
  url,
  headers: { 'X-Ac-Token': '<YOUR_TOKEN_HERE>', ...extraHeaders },
});

describe('update: applies upstream MCP config changes', () => {
  let upstreamContent: string;
  let installerHomeDir: string;
  let projectRoot: string;

  const setServers = (servers: Record<string, unknown>) =>
    fs.outputJson(path.join(upstreamContent, 'mcp/servers.json'), { mcpServers: servers });
  const commit = async (message: string) => {
    const g = simpleGit(upstreamContent);
    await g.add('.').commit(message);
  };
  const localMcp = () => fs.readJson(path.join(projectRoot, '.codebuddy/mcp.json'));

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
    await setServers({ docsmcp: upstream('http://v1') });

    const git = simpleGit(upstreamContent);
    await git.init(['--initial-branch=master']);
    await git.addConfig('user.email', 'x@y'); await git.addConfig('user.name', 't');
    await git.addConfig('core.excludesFile', '/dev/null');
    await git.add('.').commit('init');

    await fs.outputJson(path.join(installerHomeDir, 'config.json'), { extensionsRepoUrl: upstreamContent });

    // Bootstrap: docsmcp already installed with its token resolved. Seeding the config
    // up front means `add` has nothing to resolve, so the lock records the v1 SHA.
    await fs.outputJson(path.join(projectRoot, '.codebuddy/mcp.json'), { mcpServers: { docsmcp: installed('http://v1') } });
    await runAdd({
      scope: 'project',
      agents: ['codebuddy'],
      projectRoot,
      selections: { mcpServers: ['docsmcp'] },
    } as any);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.remove(upstreamContent); await fs.remove(installerHomeDir); await fs.remove(projectRoot);
  });

  it('replaces an installed server with the new upstream url, keeping the harvested token', async () => {
    await setServers({ docsmcp: upstream('http://v2') });
    await commit('bump docsmcp url');

    await runUpdate({ scope: 'project', projectRoot, yes: true });

    const mcp = await localMcp();
    expect(mcp.mcpServers.docsmcp.url).toBe('http://v2');
    expect(mcp.mcpServers.docsmcp.headers['X-Ac-Token']).toBe(TOKEN);

    // Lock converges, so a second run is a no-op.
    const lock = await fs.readJson(path.join(projectRoot, '.agent-extensions.lock'));
    expect(lock.agents.codebuddy.mcp.docsmcp.sha)
      .toBe(sha256OfString(JSON.stringify(upstream('http://v2'))));

    await runUpdate({ scope: 'project', projectRoot, yes: true });
    expect((await localMcp()).mcpServers.docsmcp.url).toBe('http://v2');
  }, 60000);

  it('leaves the local config alone with --keep-mcp', async () => {
    await setServers({ docsmcp: upstream('http://v2') });
    await commit('bump docsmcp url');

    await runUpdate({ scope: 'project', projectRoot, yes: true, keepMcp: true });

    expect((await localMcp()).mcpServers.docsmcp.url).toBe('http://v1');
    // The change is still acknowledged in the lock — same as the old keep policy.
    const lock = await fs.readJson(path.join(projectRoot, '.agent-extensions.lock'));
    expect(lock.agents.codebuddy.mcp.docsmcp.sha)
      .toBe(sha256OfString(JSON.stringify(upstream('http://v2'))));
  }, 60000);

  it('reports the change on --dry-run without applying it', async () => {
    await setServers({ docsmcp: upstream('http://v2') });
    await commit('bump docsmcp url');
    const before = await localMcp();

    await runUpdate({ scope: 'project', projectRoot, dryRun: true });

    expect(await localMcp()).toEqual(before);
  }, 60000);

  it('keeps the local config without prompting when upstream needs a credential we do not have', async () => {
    await setServers({
      docsmcp: upstream('http://v2', { 'X-New-Secret': '<YOUR_NEW_SECRET_HERE>' }),
    });
    await commit('bump docsmcp with a new credential');

    await runUpdate({ scope: 'project', projectRoot, yes: true });

    // Reaching this assertion at all proves no prompt was attempted (the mock throws).
    const mcp = await localMcp();
    expect(mcp.mcpServers.docsmcp.url).toBe('http://v1');
    expect(mcp.mcpServers.docsmcp.headers['X-New-Secret']).toBeUndefined();
  }, 60000);
});
