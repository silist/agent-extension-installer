/**
 * Replace the `name:` field in the YAML frontmatter of a SKILL.md.
 * Only the first match (the frontmatter one) is replaced. Returns the
 * original string if there is no `name:` line matching the pattern.
 *
 * Note: this regex matches any line starting with `name:` at the start of
 * a line. Callers should only invoke this on files that have a frontmatter
 * block — the first `name:` line in a well-formed SKILL.md is always the
 * frontmatter field.
 */
export function updateSkillNameField(content: string, newName: string): string {
  return content.replace(/^name:\s*[^\n]+$/m, `name: ${newName}`);
}
