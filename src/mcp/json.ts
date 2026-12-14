import fs from 'fs-extra';
import type { McpServersFile } from '../types.js';

/**
 * Read a JSON config file, treating an empty (or whitespace-only) file as `{}`.
 * Some agents create a zero-byte `mcp_config.json` on first launch; JSON.parse
 * would otherwise throw `Unexpected end of JSON input` and abort the install.
 */
async function readJsonObject(file: string): Promise<Record<string, unknown>> {
  const text = await fs.readFile(file, 'utf8');
  if (!text.trim()) return {};
  try {
    return JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
  } catch (e) {
    throw new SyntaxError(`${file}: ${(e as Error).message}`);
  }
}

export async function readJsonMcp(file: string, rootKey: string): Promise<McpServersFile> {
  if (!(await fs.pathExists(file))) return { mcpServers: {} };
  const data = await readJsonObject(file);
  const servers = (data[rootKey] ?? {}) as McpServersFile['mcpServers'];
  return { mcpServers: servers };
}

export async function writeJsonMcp(file: string, rootKey: string, content: McpServersFile): Promise<void> {
  let existing: Record<string, unknown> = {};
  if (await fs.pathExists(file)) existing = await readJsonObject(file);
  existing[rootKey] = content.mcpServers;
  await fs.outputJson(file, existing, { spaces: 2 });
}
