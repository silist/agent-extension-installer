import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import * as paths from '../../src/paths';
import { installBundledSkill, installExternalSkill } from '../../src/installers/skill';

describe('skill installers', () => {
  let workdir: string;
  let installerHomeDir: string;
  beforeAll(async () => {
    workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'work-'));
    installerHomeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'installer-'));
    vi.spyOn(paths, 'installerHome').mockReturnValue(installerHomeDir);
    vi.spyOn(paths, 'contentRepoDir').mockReturnValue(path.join(installerHomeDir, 'agent-extensions'));
    vi.spyOn(paths, 'externalDir').mockImplementation((n) => path.join(installerHomeDir, 'external', n));
    // build a fake content repo with one bundled skill
    const skillSrc = path.join(installerHomeDir, 'agent-extensions', 'skills/workflow/code-review');
    await fs.outputFile(path.join(skillSrc, 'SKILL.md'), '---\nname: code-review\n---\nbody');
    // build a fake external repo
    const extSrc = path.join(installerHomeDir, 'external/anthropics-skills/skills/pdf');
    await fs.outputFile(path.join(extSrc, 'SKILL.md'), '---\nname: pdf\n---\nbody');
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.remove(workdir);
    await fs.remove(installerHomeDir);
  });
  it('installs bundled skill by copy', async () => {
    const dst = path.join(workdir, '.codebuddy/skills');
    const rec = await installBundledSkill('code-review', 'skills/workflow/code-review', dst);
    expect(rec.kind).toBe('bundled');
    expect(await fs.pathExists(path.join(dst, 'code-review/SKILL.md'))).toBe(true);
  });
  it('installs external skill by symlink', async () => {
    const dst = path.join(workdir, '.codebuddy/skills');
    const rec = await installExternalSkill('pdf', 'anthropics-skills', 'skills/pdf', 'deadbeef', dst);
    expect(rec.kind).toBe('external');
    const stat = await fs.lstat(path.join(dst, 'pdf'));
    expect(stat.isSymbolicLink()).toBe(true);
    expect(await fs.pathExists(path.join(dst, 'pdf/SKILL.md'))).toBe(true);
  });
});
