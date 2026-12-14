import path from 'node:path';
import fs from 'fs-extra';
import type { AgentDescriptor, McpServerConfig, InstalledMcpRecord } from '../types.js';
import { mergeJsonServers, type ConflictDecision } from '../mcp/merge.js';
import { readMcpConfig, writeMcpConfig } from '../mcp/io.js';
import { sha256OfString } from '../util/sha.js';
import { log } from '../util/logger.js';
import { assertMcpServerName } from '../util/names.js';

export interface InstallMcpResult {
  records: Record<string, InstalledMcpRecord>;
  added: string[];
  replaced: string[];
  kept: string[];
  skipped: string[];
  unchanged: string[];
}

export async function installMcpForAgent(
  agent: AgentDescriptor,
  agentRoot: string,
  selected: Record<string, McpServerConfig>,
  decide: (name: string, exV: McpServerConfig, inV: McpServerConfig) => ConflictDecision,
): Promise<InstallMcpResult> {
  if (!agent.mcpConfigPath) throw new Error(`Agent ${agent.id} does not support MCP`);
  for (const name of Object.keys(selected)) assertMcpServerName(name, agent.id);
  const cfgFile = path.join(agentRoot, agent.mcpConfigPath);
  await fs.ensureDir(path.dirname(cfgFile));

  const existing = await readMcpConfig(agent, cfgFile);
  const result = mergeJsonServers(existing, selected, decide);
  await writeMcpConfig(agent, cfgFile, result.merged);

  const records: Record<string, InstalledMcpRecord> = {};
  for (const name of [...result.added, ...result.replaced]) {
    records[name] = { sha: sha256OfString(JSON.stringify(selected[name])) };
  }
  log.info(`[${agent.id}] mcp: +${result.added.length} ~${result.replaced.length} =${result.kept.length} ⊘${result.skipped.length} ✓${result.unchanged.length}`);
  return { records, added: result.added, replaced: result.replaced, kept: result.kept, skipped: result.skipped, unchanged: result.unchanged };
}
