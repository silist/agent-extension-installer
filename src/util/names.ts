import fs from 'fs-extra';
import YAML from 'yaml';
import { extractFrontmatter } from './frontmatter.js';

/** Agent Skills spec: lowercase letters, digits, hyphens. */
export const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Intersection of MCP name constraints across agents.
 * `@deepseek-ai/dsh-mcp-client` requires `^[A-Za-z0-9_-]{1,32}$` (lib/index.js).
 */
export const MCP_SERVER_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;

export function isValidSkillName(name: string): boolean {
  return SKILL_NAME_RE.test(name);
}

export function isValidMcpServerName(name: string): boolean {
  return MCP_SERVER_NAME_RE.test(name);
}

export function assertSkillName(name: string, context?: string): void {
  if (isValidSkillName(name)) return;
  const where = context ? ` (${context})` : '';
  throw new Error(
    `Invalid skill name "${name}"${where}. Agent Skills require ^[a-z0-9-]+$ (lowercase letters, digits, hyphens).`,
  );
}

export function assertMcpServerName(name: string, context?: string): void {
  if (isValidMcpServerName(name)) return;
  const where = context ? ` (${context})` : '';
  throw new Error(
    `Invalid MCP serverName "${name}"${where}. @deepseek-ai/dsh-mcp-client requires ^[A-Za-z0-9_-]{1,32}$.`,
  );
}

/** Directory/manifest name must match SKILL.md frontmatter `name` and the Agent Skills spec. */
export async function assertSkillMdName(skillMdPath: string, expectedName: string): Promise<void> {
  assertSkillName(expectedName, 'directory');
  if (!(await fs.pathExists(skillMdPath))) return;
  const text = await fs.readFile(skillMdPath, 'utf8');
  const fm = extractFrontmatter(text);
  if (!fm) return;
  const parsed = YAML.parse(fm) as Record<string, unknown> | null;
  const name = parsed?.name;
  if (typeof name !== 'string') return;
  assertSkillName(name, skillMdPath);
  if (name !== expectedName) {
    throw new Error(
      `SKILL.md name "${name}" must match directory name "${expectedName}" (${skillMdPath})`,
    );
  }
}
