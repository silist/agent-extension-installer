import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { runRemove } from '../../src/commands/remove';

// Drive the TUI programmatically: pick the claude agent and a fixed set of items.
const state = vi.hoisted(() => ({
  agents: [] as string[],
  picked: [] as string[],
}));

vi.mock('../../src/interactive/prompts', () => ({
  pickInstalledAgents: async () => state.agents,
  pickInstalledItems: async (items: any[]) => items.filter(i => state.picked.includes(`${i.kind}:${i.name}`)),
  confirmRemove: async () => true,
}));

describe('runRemove (interactive flow)', () => {
  let projectRoot: string;
  let lockFile: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'remove-tui-'));
    lockFile = path.join(projectRoot, '.agent-extensions.lock');
    state.agents = ['claude'];
    state.picked = ['skill:foo', 'command:obsidian', 'mcp:docsmcp', 'rules:a.md'];

    const claudeRoot = path.join(projectRoot, '.claude');
    const codexRoot = path.join(projectRoot, '.codex');
    await fs.outputJson(lockFile, {
      version: 1,
      extensionsRepo: { url: 'x', commit: 'c', fetchedAt: '' },
      agents: {
        claude: {
          scope: 'project', root: claudeRoot,
          skills: {
            foo: { kind: 'bundled', sourcePath: 'skills/foo', sha: 's' },
            bar: { kind: 'bundled', sourcePath: 'skills/bar', sha: 's' },
          },
          commands: { obsidian: { files: 1, sha: 's' } },
          mcp: { docsmcp: { sha: 's' }, keep: { sha: 's' } },
          rules: { 'a.md': { sha: 's' } },
        },
        codex: {
          scope: 'project', root: codexRoot,
          skills: { foo: { kind: 'bundled', sourcePath: 'skills/foo', sha: 's' } },
          commands: {}, mcp: {}, rules: {},
        },
      },
    });

    await fs.outputFile(path.join(claudeRoot, 'skills/foo/SKILL.md'), 'foo');
    await fs.outputFile(path.join(claudeRoot, 'skills/bar/SKILL.md'), 'bar');
    await fs.outputFile(path.join(claudeRoot, 'commands/obsidian/a.txt'), 'a');
    await fs.outputFile(path.join(claudeRoot, 'rules/a.md'), 'a');
    await fs.outputJson(path.join(claudeRoot, '.claude.json'),
      { mcpServers: { docsmcp: { url: 'http://x' }, keep: { url: 'http://y' } } });
    await fs.outputFile(path.join(codexRoot, 'skills/foo/SKILL.md'), 'foo');
  });

  afterEach(async () => {
    vi.clearAllMocks();
    await fs.remove(projectRoot);
  });

  it('removes only the selected items from the selected agents', async () => {
    await runRemove({ scope: 'project', projectRoot, yes: true });

    const claudeRoot = path.join(projectRoot, '.claude');
    expect(await fs.pathExists(path.join(claudeRoot, 'skills/foo'))).toBe(false);
    expect(await fs.pathExists(path.join(claudeRoot, 'skills/bar'))).toBe(true);
    expect(await fs.pathExists(path.join(claudeRoot, 'commands/obsidian'))).toBe(false);
    expect(await fs.pathExists(path.join(claudeRoot, 'rules/a.md'))).toBe(false);

    const mcp = await fs.readJson(path.join(claudeRoot, '.claude.json'));
    expect(Object.keys(mcp.mcpServers)).toEqual(['keep']);

    // Other agent is untouched
    expect(await fs.pathExists(path.join(projectRoot, '.codex/skills/foo/SKILL.md'))).toBe(true);

    const lock = await fs.readJson(lockFile);
    expect(Object.keys(lock.agents.claude.skills)).toEqual(['bar']);
    expect(lock.agents.claude.commands).toEqual({});
    expect(lock.agents.claude.rules).toEqual({});
    expect(Object.keys(lock.agents.claude.mcp)).toEqual(['keep']);
    expect(lock.agents.codex.skills.foo).toBeDefined();
  });
});
