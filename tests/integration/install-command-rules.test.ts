import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import * as paths from '../../src/paths';
import { installCommandGroup } from '../../src/installers/command';
import { installRulesFile } from '../../src/installers/rules';

describe('command and rules installers', () => {
  let workdir: string;
  let home: string;
  beforeAll(async () => {
    workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'work-'));
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'home-'));
    vi.spyOn(paths, 'contentRepoDir').mockReturnValue(path.join(home, 'agent-extensions'));
    const cmdSrc = path.join(home, 'agent-extensions/commands/obsidian');
    await fs.outputFile(path.join(cmdSrc, 'a.md'), 'A');
    await fs.outputFile(path.join(cmdSrc, 'b.md'), 'B');
    const rulesSrc = path.join(home, 'agent-extensions/rules');
    await fs.outputFile(path.join(rulesSrc, 'agent-extensions-rules.md'), 'rules-text');
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.remove(workdir); await fs.remove(home);
  });
  it('installs command group', async () => {
    const dst = path.join(workdir, '.codebuddy/commands');
    const r = await installCommandGroup('obsidian', dst);
    expect(r.files).toBe(2);
    expect(await fs.pathExists(path.join(dst, 'obsidian/a.md'))).toBe(true);
  });
  it('installs rules file (overwrite)', async () => {
    const dst = path.join(workdir, '.codebuddy/rules');
    await fs.outputFile(path.join(dst, 'agent-extensions-rules.md'), 'OLD');
    const r = await installRulesFile('rules/agent-extensions-rules.md', dst);
    expect(r.sha).toMatch(/^[0-9a-f]{64}$/);
    expect(await fs.readFile(path.join(dst, 'agent-extensions-rules.md'), 'utf8')).toBe('rules-text');
  });
});
