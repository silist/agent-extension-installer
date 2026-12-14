import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import * as paths from '../../src/paths';
import { buildRemovableItems, removeRules } from '../../src/commands/remove';
import type { LockFile } from '../../src/types';

function makeLock(): LockFile {
  return {
    version: 1,
    extensionsRepo: { url: 'x', commit: 'c', fetchedAt: '' },
    agents: {
      codex: {
        scope: 'project', root: '/tmp/codex',
        skills: {
          foo: { kind: 'external', repo: 'ext', subPath: 'skills/foo', sha: 's' },
          bar: { kind: 'bundled', sourcePath: 'skills/bar', sha: 's' },
        },
        commands: { obsidian: { files: 1, sha: 's' } },
        mcp: { docsmcp: { sha: 's' } },
        rules: { 'rules.md': { sha: 's' } },
      },
      claude: {
        scope: 'project', root: '/tmp/claude',
        skills: { foo: { kind: 'external', repo: 'ext', subPath: 'skills/foo', sha: 's' } },
        commands: {},
        mcp: { docsmcp: { sha: 's' }, other: { sha: 's' } },
        rules: {},
        plugins: { p1: { sourcePath: 'plugins/p1', sha: 's' } },
      },
    },
  };
}

describe('buildRemovableItems', () => {
  it('merges the same item across agents and groups by kind', () => {
    const items = buildRemovableItems(makeLock(), ['codex', 'claude']);

    expect(items.map(i => `${i.kind}:${i.name}`)).toEqual([
      'skill:bar',
      'skill:foo',
      'command:obsidian',
      'mcp:docsmcp',
      'mcp:other',
      'rules:rules.md',
      'plugin:p1',
    ]);
    expect(items.find(i => i.kind === 'mcp' && i.name === 'docsmcp')!.agents)
      .toEqual(['claude', 'codex']);
    expect(items.find(i => i.kind === 'skill' && i.name === 'foo')!.description)
      .toBe('external: ext/skills/foo');
  });

  it('only includes items installed for the given agents', () => {
    const items = buildRemovableItems(makeLock(), ['claude']);
    expect(items.map(i => `${i.kind}:${i.name}`)).toEqual([
      'skill:foo',
      'mcp:docsmcp',
      'mcp:other',
      'plugin:p1',
    ]);
  });
});

describe('removeRules with files filter', () => {
  let projectRoot: string;
  let lockFile: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rules-'));
    lockFile = path.join(projectRoot, 'lock.json');
    vi.spyOn(paths, 'lockPath').mockReturnValue(lockFile);

    const lock = makeLock();
    lock.agents = {
      claude: {
        scope: 'project', root: projectRoot,
        skills: {}, commands: {}, mcp: {},
        rules: { 'a.md': { sha: 's' }, 'b.md': { sha: 's' } },
      },
    };
    await fs.outputJson(lockFile, lock);
    await fs.outputFile(path.join(projectRoot, '.claude', 'rules', 'a.md'), 'a');
    await fs.outputFile(path.join(projectRoot, '.claude', 'rules', 'b.md'), 'b');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.remove(projectRoot);
  });

  it('removes only the selected files and keeps the rest in the lock', async () => {
    await removeRules({ scope: 'project', projectRoot, agents: ['claude'], files: ['b.md'] });

    expect(await fs.pathExists(path.join(projectRoot, '.claude', 'rules', 'a.md'))).toBe(true);
    expect(await fs.pathExists(path.join(projectRoot, '.claude', 'rules', 'b.md'))).toBe(false);

    const lock = await fs.readJson(lockFile);
    expect(Object.keys(lock.agents.claude.rules)).toEqual(['a.md']);
  });

  it('removes files when lock keys are manifest paths like rules/a.md', async () => {
    const lock = await fs.readJson(lockFile);
    lock.agents.claude.rules = { 'rules/a.md': { sha: 's' } };
    await fs.outputJson(lockFile, lock);

    await removeRules({ scope: 'project', projectRoot, agents: ['claude'] });

    expect(await fs.pathExists(path.join(projectRoot, '.claude', 'rules', 'a.md'))).toBe(false);
    const updated = await fs.readJson(lockFile);
    expect(updated.agents.claude.rules).toEqual({});
  });
});
