import fs from 'fs-extra';
import YAML from 'yaml';
import type { McpServersFile, McpServerConfig } from '../types.js';
import { jsonToDshMcp, dshMcpToJson } from './convert.js';

export const DSH_MCP_CLIENT = '@deepseek-ai/dsh-mcp-client';

type PluginRow = {
  id?: unknown;
  name?: unknown;
  config?: Record<string, unknown>;
  [k: string]: unknown;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isMcpClientRow(row: unknown): row is PluginRow {
  return isRecord(row)
    && row.name === DSH_MCP_CLIENT
    && isRecord(row.config)
    && typeof row.config.serverName === 'string';
}

async function readOps(file: string): Promise<unknown[]> {
  if (!(await fs.pathExists(file))) return [];
  const text = await fs.readFile(file, 'utf8');
  if (!text.trim()) return [];
  const parsed = YAML.parse(text);
  if (parsed == null) return [];
  if (!Array.isArray(parsed)) throw new Error(`Expected YAML array in ${file}`);
  return parsed;
}

export async function readCordisMcp(file: string): Promise<McpServersFile> {
  const ops = await readOps(file);
  const mcpServers: Record<string, McpServerConfig> = {};
  for (const op of ops) {
    if (!isRecord(op) || !Array.isArray(op.insert)) continue;
    for (const row of op.insert) {
      if (!isMcpClientRow(row)) continue;
      const name = row.config!.serverName as string;
      mcpServers[name] = dshMcpToJson(row.config!);
    }
  }
  return { mcpServers };
}

export async function writeCordisMcp(file: string, content: McpServersFile): Promise<void> {
  const ops = await readOps(file);
  const desired = content.mcpServers;
  const seen = new Set<string>();
  const nextOps: unknown[] = [];

  for (const op of ops) {
    if (!isRecord(op) || !Array.isArray(op.insert)) {
      nextOps.push(op);
      continue;
    }
    const remaining: unknown[] = [];
    for (const row of op.insert) {
      if (!isMcpClientRow(row)) {
        remaining.push(row);
        continue;
      }
      const name = row.config!.serverName as string;
      const incoming = desired[name];
      if (incoming === undefined) continue;
      seen.add(name);
      const currentJson = dshMcpToJson(row.config!);
      if (JSON.stringify(currentJson) === JSON.stringify(incoming)) {
        remaining.push(row);
      } else {
        remaining.push({
          ...row,
          id: row.id ?? `mcp-${name}`,
          name: DSH_MCP_CLIENT,
          config: jsonToDshMcp(name, incoming),
        });
      }
    }
    if (remaining.length === 0) continue;
    nextOps.push({ ...op, insert: remaining });
  }

  for (const [name, cfg] of Object.entries(desired)) {
    if (seen.has(name)) continue;
    nextOps.push({
      insert: [{
        id: `mcp-${name}`,
        name: DSH_MCP_CLIENT,
        config: jsonToDshMcp(name, cfg),
      }],
    });
  }

  await fs.outputFile(file, YAML.stringify(nextOps));
}
