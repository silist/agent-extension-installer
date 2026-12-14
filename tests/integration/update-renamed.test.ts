import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import * as paths from '../../src/paths';
import { readLock, writeLock, ensureAgentEntry, emptyLock } from '../../src/lock';
import { runUpdate } from '../../src/commands/update';

describe('update: renamed skill decision replay', () => {
  let installerHomeDir: string;
  let projectRoot: string;
  let upstreamContent: string;

  beforeAll(async () => {
    installerHomeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'inh-'));
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'proj-'));
    upstreamContent = await fs.mkdtemp(path.join(os.tmpdir(), 'upstream-'));

    vi.spyOn(paths, 'installerHome').mockReturnValue(installerHomeDir);
    vi.spyOn(paths, 'contentRepoDir').mockReturnValue(path.join(installerHomeDir, 'agent-extensions'));
    vi.spyOn(paths, 'externalDir').mockImplementation((n) => path.join(installerHomeDir, 'external', n));
    vi.spyOn(paths, 'configPath').mockReturnValue(path.join(installerHomeDir, 'config.json'));
    vi.spyOn(paths, 'lockPath').mockImplementation((scope, pr) => {
      if (scope === 'global') return path.join(installerHomeDir, 'lock.json');
      return path.join(pr ?? projectRoot, '.agent-extensions.lock');
    });

    // 源 content repo（v1）
    const c = upstreamContent;
    await fs.outputFile(path.join(c, 'skills/wf/find/SKILL.md'),
      '---\nname: find\ndescription: v1\n---\nv1 body');
    await fs.outputFile(path.join(c, 'external-skills.yaml'), 'repos: []\n');
    await fs.outputFile(path.join(c, 'manifest.yaml'),
`version: 1
skills:
  bundled:
    workflow:
      find: { path: skills/wf/find }
  external_repos_file: external-skills.yaml
commands: { groups: [] }
mcp: { servers_file: mcp/servers.json }
rules: { files: [] }
`);
    await fs.outputJson(path.join(c, 'mcp/servers.json'), { mcpServers: {} });
    const git = simpleGit(c);
    await git.init(['--initial-branch=master']);
    await git.addConfig('user.email', 'x@y'); await git.addConfig('user.name', 't');
    await git.addConfig('core.excludesFile', '/dev/null');
    await git.add('.').commit('v1');
    await fs.outputJson(path.join(installerHomeDir, 'config.json'), { extensionsRepoUrl: upstreamContent });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.remove(installerHomeDir); await fs.remove(projectRoot); await fs.remove(upstreamContent);
  });

  it('renamed bundled skill: update copies and replays name rewrite', async () => {
    // 先 runUpdate 让 ensureContentRepo clone 源
    await runUpdate({ scope: 'project', projectRoot, yes: true });

    // 构造 lock: codebuddy 有 renamed skill "find-renamed"
    const root = path.join(projectRoot, '.codebuddy');
    await fs.ensureDir(path.join(root, 'skills'));
    await fs.outputFile(path.join(root, 'skills/find-renamed/SKILL.md'),
      '---\nname: find-renamed\ndescription: old\n---\nold body');
    const lockPath = path.join(projectRoot, '.agent-extensions.lock');
    const lock = emptyLock(upstreamContent, 'v1', '2026-01-01T00:00:00Z');
    const entry = ensureAgentEntry(lock, 'codebuddy', 'project', root);
    entry.skills['find-renamed'] = {
      kind: 'bundled', sourcePath: 'skills/wf/find', sha: 'old-sha-mismatched',
      renamedFrom: 'find',
    };
    await writeLock(lockPath, lock);

    // 更新源 repo 到 v2
    const git = simpleGit(upstreamContent);
    await fs.outputFile(path.join(upstreamContent, 'skills/wf/find/SKILL.md'),
      '---\nname: find\ndescription: v2\n---\nv2 body');
    await git.add('.').commit('v2');

    await runUpdate({ scope: 'project', projectRoot, yes: true });

    const text = await fs.readFile(path.join(root, 'skills/find-renamed/SKILL.md'), 'utf8');
    expect(text).toContain('v2 body');
    expect(text).toContain('name: find-renamed');
    expect(text).not.toMatch(/^name: find$/m);
  }, 60000);

  it('renamed external skill: update copies and replays name rewrite', async () => {
    // 创建源 external repo
    const extRepoSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'extsrc-'));
    await fs.outputFile(path.join(extRepoSrc, 'skills/find/SKILL.md'),
      '---\nname: find\ndescription: v1\n---\nv1');
    const gitE = simpleGit(extRepoSrc);
    await gitE.init(['--initial-branch=master']);
    await gitE.addConfig('user.email', 'x@y'); await gitE.addConfig('user.name', 't');
    await gitE.addConfig('core.excludesFile', '/dev/null');
    await gitE.add('.').commit('v1');

    // 更新 content repo 的 external-skills.yaml 注册该 repo
    await fs.outputFile(path.join(upstreamContent, 'external-skills.yaml'),
      `repos:\n- name: ext-skills\n  url: ${extRepoSrc}\n  skills_dir: .\n`);
    const gitC = simpleGit(upstreamContent);
    await gitC.add('.').commit('add ext repo');

    // runUpdate 让 ensureExternalRepo clone
    await runUpdate({ scope: 'project', projectRoot, yes: true });

    // 构造 lock: claude 有 renamed external skill
    const root = path.join(projectRoot, '.claude');
    await fs.ensureDir(path.join(root, 'skills'));
    await fs.outputFile(path.join(root, 'skills/find-renamed/SKILL.md'),
      '---\nname: find-renamed\ndescription: old\n---\nold');
    const lockPath = path.join(projectRoot, '.agent-extensions.lock');
    const lock = emptyLock(upstreamContent, 'v1', '2026-01-01T00:00:00Z');
    const entry = ensureAgentEntry(lock, 'claude', 'project', root);
    entry.skills['find-renamed'] = {
      kind: 'external', repo: 'ext-skills', subPath: 'skills/find',
      repoCommit: 'old-commit-mismatched',
      linkTarget: path.join(installerHomeDir, 'external/ext-skills/skills/find'),
      sha: 'old', renamedFrom: 'find',
    };
    await writeLock(lockPath, lock);

    // 更新源 ext repo 到 v2
    await fs.outputFile(path.join(extRepoSrc, 'skills/find/SKILL.md'),
      '---\nname: find\ndescription: v2\n---\nv2');
    await gitE.add('.').commit('v2');

    await runUpdate({ scope: 'project', projectRoot, yes: true });

    const text = await fs.readFile(path.join(root, 'skills/find-renamed/SKILL.md'), 'utf8');
    expect(text).toContain('v2');
    expect(text).toContain('name: find-renamed');
    expect(text).not.toMatch(/^name: find$/m);

    await fs.remove(extRepoSrc);
  }, 60000);

  it('renamed skill source deleted: not stale, preserved', async () => {
    // external-skills.yaml 为空
    await fs.outputFile(path.join(upstreamContent, 'external-skills.yaml'), `repos: []\n`);
    const git = simpleGit(upstreamContent);
    await git.add('.').commit('empty ext');

    const root = path.join(projectRoot, '.cursor');
    await fs.ensureDir(path.join(root, 'skills'));
    await fs.outputFile(path.join(root, 'skills/orphan-renamed/SKILL.md'),
      '---\nname: orphan-renamed\n---\nbody');
    const lockPath = path.join(projectRoot, '.agent-extensions.lock');
    const lock = emptyLock(upstreamContent, 'v1', '2026-01-01T00:00:00Z');
    const entry = ensureAgentEntry(lock, 'cursor', 'project', root);
    entry.skills['orphan-renamed'] = {
      kind: 'external', repo: 'deleted-repo', subPath: 'skills/orphan',
      repoCommit: 'old', sha: 'old', renamedFrom: 'orphan',
    };
    await writeLock(lockPath, lock);

    await runUpdate({ scope: 'project', projectRoot, yes: true });

    expect(await fs.pathExists(path.join(root, 'skills/orphan-renamed/SKILL.md'))).toBe(true);
    const after = await readLock(lockPath);
    expect(after.agents.cursor.skills['orphan-renamed']).toBeDefined();
  }, 60000);
});
