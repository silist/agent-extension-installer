import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import * as paths from '../../src/paths';
import { runAdd } from '../../src/commands/add';
import { runReclaim } from '../../src/commands/reclaim';

describe('reclaim: exclusive skills/mcp ownership', () => {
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
commands: { groups: [] }
mcp: { servers_file: mcp/servers.json }
rules: { files: [] }
`);
    await fs.outputFile(path.join(c, 'external-skills.yaml'), 'repos: []\n');
    await fs.outputFile(path.join(c, 'skills/workflow/code-review/SKILL.md'), '---\nname: code-review\n---\n');
    await fs.outputJson(path.join(c, 'mcp/servers.json'), {
      mcpServers: { docsmcp: { url: 'http://docsmcp' } },
    });

    const git = simpleGit(c);
    await git.init(['--initial-branch=master']);
    await git.addConfig('user.email', 'x@y'); await git.addConfig('user.name', 't');
    await git.addConfig('core.excludesFile', '/dev/null');
    await git.add('.').commit('init');

    await fs.outputJson(path.join(installerHomeDir, 'config.json'), { extensionsRepoUrl: upstreamContent });

    await runAdd({
      scope: 'project',
      agents: ['codebuddy', 'cursor'],
      projectRoot,
      selections: {
        bundled: ['workflow/code-review'],
        externalPicks: [],
        commandGroups: [],
        mcpServers: ['docsmcp'],
        rulesFiles: [],
        plugins: [],
      },
    } as any);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.remove(upstreamContent); await fs.remove(installerHomeDir); await fs.remove(projectRoot);
  });

  it('breaks a shared skills symlink, drops unmanaged skills/mcp, empties extra roots', async () => {
    const cbSkills = path.join(projectRoot, '.codebuddy/skills');
    const cuSkills = path.join(projectRoot, '.cursor/skills');
    await fs.remove(cuSkills);
    await fs.symlink(cbSkills, cuSkills);
    await fs.outputFile(path.join(cbSkills, 'IDESkills', 'foo', 'SKILL.md'), 'injected');
    await fs.outputJson(path.join(projectRoot, '.cursor/mcp.json'), {
      mcpServers: {
        docsmcp: { url: 'http://docsmcp' },
        chrome: { url: 'http://extra' },
      },
    });
    const extra = path.join(projectRoot, '.extra-skills');
    await fs.outputFile(path.join(extra, 'grill-me', 'SKILL.md'), 'npx');

    const dry = await runReclaim({
      scope: 'project',
      projectRoot,
      dryRun: true,
      extraSkillRoots: [extra],
    });
    expect(dry.agents.cursor.brokeSymlink).toBe(cbSkills);
    expect(dry.agents.codebuddy.removedSkills).toContain('IDESkills');
    expect(dry.agents.cursor.removedMcp).toContain('chrome');
    expect(dry.extraRoots[extra]).toContain('grill-me');
    expect(await fs.lstat(cuSkills).then(s => s.isSymbolicLink())).toBe(true);
    expect(await fs.pathExists(path.join(cbSkills, 'IDESkills/foo/SKILL.md'))).toBe(true);

    await runReclaim({
      scope: 'project',
      projectRoot,
      yes: true,
      extraSkillRoots: [extra],
    });

    const cuStat = await fs.lstat(cuSkills);
    expect(cuStat.isSymbolicLink()).toBe(false);
    expect(await fs.pathExists(path.join(cuSkills, 'code-review/SKILL.md'))).toBe(true);
    expect(await fs.pathExists(path.join(cbSkills, 'code-review/SKILL.md'))).toBe(true);
    expect(await fs.pathExists(path.join(cbSkills, 'IDESkills'))).toBe(false);
    expect(await fs.pathExists(path.join(extra, 'grill-me'))).toBe(false);
    const mcp = await fs.readJson(path.join(projectRoot, '.cursor/mcp.json'));
    expect(mcp.mcpServers.docsmcp).toBeDefined();
    expect(mcp.mcpServers.chrome).toBeUndefined();
  });

  it('keepUnmanaged leaves extra skills, extra MCP, and extra roots; still fixes skills-dir symlink', async () => {
    const cbSkills = path.join(projectRoot, '.codebuddy/skills');
    const cuSkills = path.join(projectRoot, '.cursor/skills');
    await fs.remove(cuSkills);
    await fs.symlink(cbSkills, cuSkills);
    await fs.outputFile(path.join(cbSkills, 'hand-rolled', 'SKILL.md'), 'mine');
    await fs.outputJson(path.join(projectRoot, '.cursor/mcp.json'), {
      mcpServers: {
        docsmcp: { url: 'http://docsmcp' },
        chrome: { url: 'http://extra' },
      },
    });
    const extra = path.join(projectRoot, '.extra-skills');
    await fs.outputFile(path.join(extra, 'grill-me', 'SKILL.md'), 'npx');

    const r = await runReclaim({
      scope: 'project',
      projectRoot,
      yes: true,
      keepUnmanaged: true,
      extraSkillRoots: [extra],
    });

    expect(r.agents.cursor.brokeSymlink).toBe(cbSkills);
    expect(r.agents.codebuddy.removedSkills).toEqual([]);
    expect(r.agents.cursor.removedMcp).toEqual([]);
    expect(r.extraRoots[extra] ?? []).toEqual([]);
    expect(await fs.lstat(cuSkills).then(s => s.isSymbolicLink())).toBe(false);
    expect(await fs.pathExists(path.join(cuSkills, 'code-review/SKILL.md'))).toBe(true);
    expect(await fs.pathExists(path.join(cbSkills, 'hand-rolled/SKILL.md'))).toBe(true);
    expect(await fs.pathExists(path.join(extra, 'grill-me/SKILL.md'))).toBe(true);
    const mcp = await fs.readJson(path.join(projectRoot, '.cursor/mcp.json'));
    expect(mcp.mcpServers.docsmcp).toBeDefined();
    expect(mcp.mcpServers.chrome).toEqual({ url: 'http://extra' });
  });
});
