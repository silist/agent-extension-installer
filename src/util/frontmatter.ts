import fs from 'fs-extra';
import YAML from 'yaml';

/** Extract the YAML frontmatter block (between leading `---` fences) from markdown. */
export function extractFrontmatter(text: string): string | undefined {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  return m ? m[1] : undefined;
}

/**
 * Read a SKILL.md file and return the `description` field from its frontmatter.
 * Returns undefined if the file is missing, has no frontmatter, or has no description.
 */
export async function readSkillDescription(skillMdPath: string): Promise<string | undefined> {
  try {
    const text = await fs.readFile(skillMdPath, 'utf8');
    const fm = extractFrontmatter(text);
    if (!fm) return undefined;
    const parsed = YAML.parse(fm) as Record<string, unknown> | null;
    const desc = parsed?.description;
    return typeof desc === 'string' && desc.trim() ? desc.trim() : undefined;
  } catch {
    return undefined;
  }
}
