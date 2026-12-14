import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import simpleGit from 'simple-git';
import * as paths from '../../src/paths';
import { readLock, writeLock, emptyLock, ensureAgentEntry } from '../../src/lock';
import { runUpdate } from '../../src/commands/update';

/**
 * A repo registered with `skills_dir: .` whose SKILL.md sits at the repo root
 * yields `subPath === ''` (path.relative(dir, dir)). Such a skill must still be
 * refreshed by `update` — otherwise lock.repoCommit never advances and every
 * subsequent update reports the skill as behind upstream.
 */
describe('update: root-level external skill (empty subPath)', () => {
  let installerHomeDir: string;
  let projectRoot: string;
  let upstreamContent: string;
  let extRepoSrc: string;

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

    // 源 content repo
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
    await fs.outputJson(path.join(upstreamContent, 'mcp/servers.json'), { mcpServers: {} });
    const gitC = simpleGit(upstreamContent);
    await gitC.init(['--initial-branch=master']);
    await gitC.addConfig('user.email', 'x@y'); await gitC.addConfig('user.name', 't');
    await gitC.addConfig('core.excludesFile', '/dev/null');
    await gitC.add('.').commit('v1');
    await fs.outputJson(path.join(installerHomeDir, 'config.json'), { extensionsRepoUrl: upstreamContent });

    // 外部仓库:SKILL.md 在仓库根 → 注册时 skills_dir: .
    extRepoSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'extsrc-'));
    await fs.outputFile(path.join(extRepoSrc, 'SKILL.md'),
      '---\nname: root-skill\ndescription: v1\n---\nv1 body');
    const gitE = simpleGit(extRepoSrc);
    await gitE.init(['--initial-branch=master']);
    await gitE.addConfig('user.email', 'x@y'); await gitE.addConfig('user.name', 't');
    await gitE.addConfig('core.excludesFile', '/dev/null');
    await gitE.add('.').commit('v1');
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.remove(installerHomeDir); await fs.remove(projectRoot);
    await fs.remove(upstreamContent); await fs.remove(extRepoSrc);
  });

  it('advances repoCommit and re-links a skill whose subPath is empty', async () => {
    // 注册外部仓库,先跑一次 update 让它 clone
    await fs.outputFile(path.join(upstreamContent, 'external-skills.yaml'),
      `repos:\n- name: root-skill\n  url: ${extRepoSrc}\n  skills_dir: .\n`);
    const gitC = simpleGit(upstreamContent);
    await gitC.add('.').commit('register root-skill');

    await runUpdate({ scope: 'project', projectRoot, yes: true });

    // 手工构造锁:已安装的根级外部 skill,repoCommit 故意落后上游
    const root = path.join(projectRoot, '.claude');
    const dest = path.join(root, 'skills/root-skill');
    const linkTarget = path.join(installerHomeDir, 'external/root-skill');
    await fs.ensureDir(path.join(root, 'skills'));
    await fs.symlink(linkTarget, dest);

    const lockPath = path.join(projectRoot, '.agent-extensions.lock');
    const lock = emptyLock(upstreamContent, 'v1', '2026-01-01T00:00:00Z');
    const entry = ensureAgentEntry(lock, 'claude', 'project', root);
    entry.skills['root-skill'] = {
      kind: 'external', repo: 'root-skill', subPath: '',
      repoCommit: 'old-commit-mismatched', linkTarget, sha: 'old',
    };
    await writeLock(lockPath, lock);

    // 上游推进到 v2
    await fs.outputFile(path.join(extRepoSrc, 'SKILL.md'),
      '---\nname: root-skill\ndescription: v2\n---\nv2 body');
    const gitE = simpleGit(extRepoSrc);
    await gitE.add('.').commit('v2');
    const head = (await gitE.revparse(['HEAD'])).trim();

    await runUpdate({ scope: 'project', projectRoot, yes: true });

    const after = await readLock(lockPath);
    expect(after.agents.claude.skills['root-skill'].repoCommit).toBe(head);
    expect((await fs.lstat(dest)).isSymbolicLink()).toBe(true);
    expect(await fs.readFile(path.join(dest, 'SKILL.md'), 'utf8')).toContain('v2 body');
  }, 60000);
});
