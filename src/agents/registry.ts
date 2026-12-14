import path from 'node:path';
import os from 'node:os';
import fs from 'fs-extra';
import type { AgentDescriptor, AgentId, Scope } from '../types.js';

const REGISTRY: AgentDescriptor[] = [
  { id: 'codebuddy',       globalRoot: '~/.codebuddy',        projectRoot: '.codebuddy',
    mcpConfigPath: 'mcp.json',     mcpFormat: 'json', mcpRootKey: 'mcpServers',
    supportsPlugins: true, pluginsDir: 'plugins', settingsPath: 'settings.json' },
  { id: 'claude',          globalRoot: '~/.claude',           projectRoot: '.claude',
    mcpConfigPath: '.claude.json', mcpFormat: 'json', mcpRootKey: 'mcpServers',
    supportsPlugins: true, pluginsDir: 'plugins', settingsPath: 'settings.json' },
  { id: 'codex',           globalRoot: '~/.codex',            projectRoot: '.codex',
    mcpConfigPath: 'config.toml',  mcpFormat: 'toml',
    commandsDir: 'prompts', commandLayout: 'flat-prefixed' },
  { id: 'cursor',          globalRoot: '~/.cursor',           projectRoot: '.cursor',
    mcpConfigPath: 'mcp.json',     mcpFormat: 'json', mcpRootKey: 'mcpServers' },
  { id: 'gemini-cli',      globalRoot: '~/.gemini',           projectRoot: '.gemini',
    mcpConfigPath: 'settings.json', mcpFormat: 'json', mcpRootKey: 'mcpServers' },
  { id: 'opencode',        globalRoot: '~/.config/opencode',  projectRoot: '.opencode',
    mcpConfigPath: 'opencode.json', mcpFormat: 'json', mcpRootKey: 'mcpServers' },
  // Pi coding agent — skills at ~/.pi/agent/skills and .pi/skills.
  // MCP is not built-in; pi-mcp-adapter reads mcp.json with mcpServers:
  { id: 'pi',              globalRoot: '~/.pi/agent',         projectRoot: '.pi',
    mcpConfigPath: 'mcp.json',     mcpFormat: 'json', mcpRootKey: 'mcpServers' },
  // DeepSeek Harness — skills at ~/.dsh/skills and .dsh/skills.
  // MCP is one @deepseek-ai/dsh-mcp-client insert row per server in cordis.patch.yml
  // (home-level file is auto-loaded for every profile):
  { id: 'dsh',             globalRoot: '~/.dsh',              projectRoot: '.dsh',
    mcpConfigPath: 'cordis.patch.yml', mcpFormat: 'cordis' },
  // Antigravity CLI (agy) — one config root holds skills/, rules/, mcp_config.json
  // and plugins/; in a workspace the same names live under .agents/. Slash
  // commands are generated from skills, so there is no commands/ directory.
  { id: 'antigravity-cli', globalRoot: '~/.gemini/config',    projectRoot: '.agents',
    mcpConfigPath: 'mcp_config.json', mcpFormat: 'json', mcpRootKey: 'mcpServers',
    supportsPlugins: true, pluginsDir: 'plugins', supportsCommands: false },
  // Skills/Commands/Rules-only agents (no MCP):
  { id: 'amp',            globalRoot: '~/.amp',           projectRoot: '.amp' },
  { id: 'antigravity',    globalRoot: '~/.antigravity',   projectRoot: '.antigravity' },
  { id: 'deepagents',     globalRoot: '~/.deepagents',    projectRoot: '.deepagents' },
  { id: 'dexto',          globalRoot: '~/.dexto',         projectRoot: '.dexto' },
  { id: 'firebender',     globalRoot: '~/.firebender',    projectRoot: '.firebender' },
  { id: 'github-copilot', globalRoot: '~/.github-copilot',projectRoot: '.github-copilot' },
  { id: 'kimi-cli',       globalRoot: '~/.kimi',          projectRoot: '.kimi' },
  { id: 'warp',           globalRoot: '~/.warp',          projectRoot: '.warp' },
  { id: 'zed',            globalRoot: '~/.config/zed',    projectRoot: '.zed' },
  { id: 'openclaw',       globalRoot: '~/.openclaw',      projectRoot: '.openclaw' },
];

export function getAgent(id: AgentId): AgentDescriptor {
  const a = REGISTRY.find(x => x.id === id);
  if (!a) throw new Error(`Unknown agent: ${id}`);
  return a;
}

export function listAgents(): AgentDescriptor[] { return REGISTRY.slice(); }

export function listMcpAgents(): AgentDescriptor[] {
  return REGISTRY.filter(a => a.mcpConfigPath);
}

export function listPluginAgents(): AgentDescriptor[] {
  return REGISTRY.filter(a => a.supportsPlugins);
}

export async function isAgentInstalled(
  a: AgentDescriptor,
  scope: Scope = 'global',
  projectRoot?: string,
): Promise<boolean> {
  return fs.pathExists(resolveRoot(a, scope, projectRoot));
}

export async function listInstalledAgents(
  scope: Scope = 'global',
  projectRoot?: string,
): Promise<AgentDescriptor[]> {
  const installed: AgentDescriptor[] = [];
  for (const a of REGISTRY) {
    if (await isAgentInstalled(a, scope, projectRoot)) installed.push(a);
  }
  return installed;
}

export function commandRoot(a: AgentDescriptor, agentRoot: string): string {
  return path.join(agentRoot, a.commandsDir ?? 'commands');
}

export function commandLayout(a: AgentDescriptor): NonNullable<AgentDescriptor['commandLayout']> {
  return a.commandLayout ?? 'grouped';
}

function expand(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function resolveRoot(a: AgentDescriptor, scope: Scope, projectRoot?: string): string {
  if (scope === 'global') return expand(a.globalRoot);
  if (!projectRoot) throw new Error('projectRoot required for project scope');
  return path.join(projectRoot, a.projectRoot);
}
