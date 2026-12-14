import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { runSync } from '../../src/commands/sync';

describe('sync: robustness against junk & broken symlinks', () => {
  let projectRoot: string;
  beforeAll(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'syncrob-'));
    const srcSkills = path.join(projectRoot, '.codebuddy', 'skills');
    await fs.ensureDir(srcSkills);
    // a real skill (has SKILL.md)
    await fs.outputFile(path.join(srcSkills, 'real-skill', 'SKILL.md'), '---\nname: real-skill\n---\nbody');
    // junk that must be skipped (e.g. from an unzipped archive)
    await fs.outputFile(path.join(srcSkills, '.git', 'config'), 'x');
    await fs.outputFile(path.join(srcSkills, '.codebuddy', 'x'), 'x');
    await fs.outputFile(path.join(srcSkills, '__MACOSX', 'x'), 'x');
    // a non-skill dir (no SKILL.md)
    await fs.outputFile(path.join(srcSkills, 'not-a-skill', 'README.md'), 'x');
    // a broken / dangling symlink — must NOT crash the sync
    await fs.symlink('/nonexistent/path/caveman', path.join(srcSkills, 'caveman'));
  });
  afterAll(async () => { await fs.remove(projectRoot); });

  it('skips junk, non-skills, and broken symlinks without crashing', async () => {
    await runSync({
      from: 'codebuddy',
      to: 'claude',
      scope: 'project',
      types: ['skill'],
      projectRoot,
    });

    const dst = path.join(projectRoot, '.claude', 'skills');
    expect(await fs.pathExists(path.join(dst, 'real-skill', 'SKILL.md'))).toBe(true);
    expect(await fs.pathExists(path.join(dst, '.git'))).toBe(false);
    expect(await fs.pathExists(path.join(dst, '.codebuddy'))).toBe(false);
    expect(await fs.pathExists(path.join(dst, '__MACOSX'))).toBe(false);
    expect(await fs.pathExists(path.join(dst, 'not-a-skill'))).toBe(false);
    expect(await fs.pathExists(path.join(dst, 'caveman'))).toBe(false);

    // lock only records the real skill
    const lock = await fs.readJson(path.join(projectRoot, '.agent-extensions.lock'));
    expect(Object.keys(lock.agents.claude.skills)).toEqual(['real-skill']);
  }, 30000);
});
