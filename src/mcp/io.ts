import type { AgentDescriptor, McpServersFile } from '../types.js';
import { tomlServersToJson } from './convert.js';
import { readJsonMcp, writeJsonMcp } from './json.js';
import { readTomlMcp, writeTomlMcp } from './toml.js';
import { readCordisMcp, writeCordisMcp } from './cordis.js';

export async function readMcpConfig(agent: AgentDescriptor, file: string): Promise<McpServersFile> {
  if (agent.mcpFormat === 'toml') {
    const t = await readTomlMcp(file);
    return { mcpServers: tomlServersToJson(t.mcp_servers as Record<string, unknown>) };
  }
  if (agent.mcpFormat === 'cordis') return readCordisMcp(file);
  return readJsonMcp(file, agent.mcpRootKey ?? 'mcpServers');
}

export async function writeMcpConfig(agent: AgentDescriptor, file: string, content: McpServersFile): Promise<void> {
  if (agent.mcpFormat === 'toml') return writeTomlMcp(file, content);
  if (agent.mcpFormat === 'cordis') return writeCordisMcp(file, content);
  return writeJsonMcp(file, agent.mcpRootKey ?? 'mcpServers', content);
}
