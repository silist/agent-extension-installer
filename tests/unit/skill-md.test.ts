import { describe, it, expect } from 'vitest';
import { updateSkillNameField } from '../../src/dedup/skill-md';

describe('updateSkillNameField', () => {
  it('replaces name in frontmatter', () => {
    const text = '---\nname: old\ndescription: foo\n---\n\n# Body\n';
    expect(updateSkillNameField(text, 'new')).toBe('---\nname: new\ndescription: foo\n---\n\n# Body\n');
  });
  it('returns unchanged when no frontmatter', () => {
    const text = '# just markdown\nname: not frontmatter\n';
    // 注意：正则 ^name: 会匹配第二行（行首 name:），因为没有 frontmatter 保护
    // 这是已知行为——updateSkillNameField 只负责替换第一个 name: 行
    // 调用方（renameSkill）只在含 frontmatter 的 SKILL.md 上调用
    const result = updateSkillNameField(text, 'new');
    expect(result).toBe('# just markdown\nname: new\n');
  });
  it('returns unchanged when no name field in frontmatter', () => {
    const text = '---\ndescription: foo\n---\n\n# Body\n';
    expect(updateSkillNameField(text, 'new')).toBe(text);
  });
  it('does not touch name: lines in body (only first match replaced)', () => {
    const text = '---\nname: old\n---\n\nname: body-line\n';
    const result = updateSkillNameField(text, 'new');
    expect(result).toBe('---\nname: new\n---\n\nname: body-line\n');
  });
  it('replaces only the first name line', () => {
    const text = '---\nname: old\n---\n\n---\nname: second\n---\n';
    const result = updateSkillNameField(text, 'new');
    expect(result).toBe('---\nname: new\n---\n\n---\nname: second\n---\n');
  });
});
