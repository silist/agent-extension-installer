import fs from 'fs-extra';
import TOML from '@iarna/toml';
import type { McpServersFile } from '../types.js';
import { jsonServersToToml } from './convert.js';

export async function readTomlMcp(file: string): Promise<{ mcp_servers: Record<string, unknown>; rest: Record<string, unknown> }> {
  if (!(await fs.pathExists(file))) return { mcp_servers: {}, rest: {} };
  const text = await fs.readFile(file, 'utf8');
  const parsed = TOML.parse(text) as Record<string, unknown>;
  const { mcp_servers = {}, ...rest } = parsed;
  return { mcp_servers: mcp_servers as Record<string, unknown>, rest };
}

export async function writeTomlMcp(file: string, content: McpServersFile): Promise<void> {
  const { rest } = await readTomlMcp(file);
  const restToml = TOML.stringify(rest as TOML.JsonMap);
  const mcpToml = jsonServersToToml(content);
  const out = (restToml.trim() ? restToml.trim() + '\n\n' : '') + mcpToml;
  await fs.outputFile(file, out);
}
