import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import * as paths from '../../src/paths';
import { runAdd } from '../../src/commands/add';
import { runUpdate } from '../../src/commands/update';
import { removeSkill } from '../../src/commands/remove';
import { configSet, configReset } from '../../src/commands/config';
import { readLock } from '../../src/lock';

describe('canonical shared skills store (.agents/skills + configurable skillsRoot)', () => {
  let upstreamContent: string;
  let upstreamExternal: string;
  let installerHomeDir: string;
  let projectRoot: string;

  beforeEach(async () => {
    upstreamContent = await fs.mkdtemp(path.join(os.tmpdir(), 'content-'));
    upstreamExternal = await fs.mkdtemp(path.join(os.tmpdir(), 'ext-'));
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

    // Init external repo
    await fs.outputFile(
      path.join(upstreamExternal, 'skills/pdf/SKILL.md'),
      '---\nname: pdf\n---\next-v1\n',
    );
    const egit = simpleGit(upstreamExternal);
    await egit.init(['--initial-branch=master']);
    await egit.addConfig('user.email', 'x@y');
    await egit.addConfig('user.name', 't');
    await egit.addConfig('core.excludesFile', '/dev/null');
    await egit.add('.').commit('init ext');

    // Init content repo
    await fs.outputFile(
      path.join(upstreamContent, 'manifest.yaml'),
      `version: 1
skills:
  bundled:
    tools:
      code-review: { path: skills/tools/code-review }
  external_repos_file: external-skills.yaml
commands: { groups: [] }
mcp: { servers_file: mcp/servers.json }
rules: { files: [] }
`,
    );
    await fs.outputFile(
      path.join(upstreamContent, 'external-skills.yaml'),
      `repos:
  - name: ext-repo
    url: ${upstreamExternal}
    skills_dir: skills/
`,
    );
    await fs.outputFile(
      path.join(upstreamContent, 'skills/tools/code-review/SKILL.md'),
      '---\nname: code-review\n---\nv1\n',
    );
    await fs.outputJson(path.join(upstreamContent, 'mcp/servers.json'), { mcpServers: {} });

    const cgit = simpleGit(upstreamContent);
    await cgit.init(['--initial-branch=master']);
    await cgit.addConfig('user.email', 'x@y');
    await cgit.addConfig('user.name', 't');
    await cgit.addConfig('core.excludesFile', '/dev/null');
    await cgit.add('.').commit('init content');

    await fs.outputJson(path.join(installerHomeDir, 'config.json'), { extensionsRepoUrl: upstreamContent });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.remove(upstreamContent);
    await fs.remove(upstreamExternal);
    await fs.remove(installerHomeDir);
    await fs.remove(projectRoot);
  });

  it('installs both bundled and external skills into .agents/skills and symlinks each agent to it', async () => {
    await runAdd({
      scope: 'project',
      agents: ['claude', 'codex', 'antigravity-cli'],
      projectRoot,
      selections: {
        bundled: ['tools/code-review'],
        externalPicks: [{ repo: 'ext-repo', subPaths: ['skills/pdf'] }],
      },
    });

    const canonicalBundled = path.join(projectRoot, '.agents/skills/code-review');
    const canonicalExternal = path.join(projectRoot, '.agents/skills/pdf');
    expect((await fs.lstat(canonicalBundled)).isDirectory()).toBe(true);
    expect((await fs.lstat(canonicalBundled)).isSymbolicLink()).toBe(false);
    expect((await fs.lstat(canonicalExternal)).isSymbolicLink()).toBe(true);

    // claude and codex symlink to .agents/skills/<name>
    for (const agentDir of ['.claude', '.codex']) {
      const bLink = path.join(projectRoot, agentDir, 'skills/code-review');
      const eLink = path.join(projectRoot, agentDir, 'skills/pdf');
      expect((await fs.lstat(bLink)).isSymbolicLink()).toBe(true);
      expect(await fs.readlink(bLink)).toBe(canonicalBundled);
      expect((await fs.lstat(eLink)).isSymbolicLink()).toBe(true);
      expect(await fs.readlink(eLink)).toBe(canonicalExternal);
    }

    // antigravity-cli in project scope uses .agents/skills directly — no self-symlink loop
    expect(await fs.readFile(path.join(canonicalBundled, 'SKILL.md'), 'utf8')).toContain('v1');
    expect(await fs.readFile(path.join(canonicalExternal, 'SKILL.md'), 'utf8')).toContain('ext-v1');

    // Removing from claude keeps .agents/skills/code-review (still used by codex & antigravity-cli)
    await removeSkill('code-review', { scope: 'project', agents: ['claude'], projectRoot });
    expect(await fs.pathExists(path.join(projectRoot, '.claude/skills/code-review'))).toBe(false);
    expect(await fs.pathExists(canonicalBundled)).toBe(true);

    // Removing from remaining agents cleans up .agents/skills/code-review
    await removeSkill('code-review', { scope: 'project', agents: ['codex', 'antigravity-cli'], projectRoot });
    expect(await fs.pathExists(canonicalBundled)).toBe(false);
  });

  it('migrates legacy copied bundled skills and supports changing skills-root via config', async () => {
    await runAdd({
      scope: 'project',
      agents: ['claude'],
      projectRoot,
      selections: { bundled: ['tools/code-review'] },
    });

    // Simulate a legacy copied directory in .claude/skills/code-review
    const claudeSkill = path.join(projectRoot, '.claude/skills/code-review');
    await fs.remove(claudeSkill);
    await fs.outputFile(
      path.join(claudeSkill, 'SKILL.md'),
      '---\nname: code-review\n---\nv1\n',
    );
    expect((await fs.lstat(claudeSkill)).isSymbolicLink()).toBe(false);

    // update should migrate the copied dir back to a symlink even if upstream SHA did not change
    await runUpdate({ scope: 'project', projectRoot, yes: true });
    expect((await fs.lstat(claudeSkill)).isSymbolicLink()).toBe(true);
    expect(await fs.readlink(claudeSkill)).toBe(path.join(projectRoot, '.agents/skills/code-review'));

    // Change skills-root to .agent and run update → re-points symlink to .agent/skills/code-review
    await configSet('skills-root', '.agent');
    await runUpdate({ scope: 'project', projectRoot, yes: true });
    const newCanonical = path.join(projectRoot, '.agent/skills/code-review');
    expect(await fs.pathExists(path.join(newCanonical, 'SKILL.md'))).toBe(true);
    expect(await fs.readlink(claudeSkill)).toBe(newCanonical);

    const lock = await readLock(path.join(projectRoot, '.agent-extensions.lock'));
    expect(lock.agents.claude.skills['code-review'].linkTarget).toBe(newCanonical);

    // Supports explicit absolute path as skills-root
    const customAbsDir = path.join(installerHomeDir, 'custom-shared-skills');
    await configSet('skills-root', customAbsDir);
    await runUpdate({ scope: 'project', projectRoot, yes: true });
    expect(await fs.readlink(claudeSkill)).toBe(path.join(customAbsDir, 'code-review'));

    // Reset skills-root back to .agents
    await configReset('skills-root');
    await runUpdate({ scope: 'project', projectRoot, yes: true });
    expect(await fs.readlink(claudeSkill)).toBe(path.join(projectRoot, '.agents/skills/code-review'));
  });
});
