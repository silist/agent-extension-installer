import { describe, it, expect } from 'vitest';
import { extractFrontmatter, readSkillDescription } from '../../src/util/frontmatter';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';

describe('frontmatter', () => {
  it('extracts frontmatter block', () => {
    const text = '---\nname: foo\ndescription: bar\n---\n\n# Body\n';
    expect(extractFrontmatter(text)).toBe('name: foo\ndescription: bar');
  });
  it('returns undefined when no frontmatter', () => {
    expect(extractFrontmatter('# just markdown\n')).toBeUndefined();
  });
  it('reads description from a SKILL.md file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sk-'));
    const p = path.join(dir, 'SKILL.md');
    await fs.writeFile(p, '---\nname: caveman\ndescription: Grunt-style replies.\n---\n\n# Caveman\n');
    expect(await readSkillDescription(p)).toBe('Grunt-style replies.');
  });
  it('returns undefined when description is absent', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sk-'));
    const p = path.join(dir, 'SKILL.md');
    await fs.writeFile(p, '---\nname: nodesc\n---\n\n# Body\n');
    expect(await readSkillDescription(p)).toBeUndefined();
  });
  it('returns undefined for missing file', async () => {
    expect(await readSkillDescription('/no/such/SKILL.md')).toBeUndefined();
  });
});
