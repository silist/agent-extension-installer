export type AgentId =
  | 'codebuddy'
  | 'claude'
  | 'codex'
  | 'cursor'
  | 'gemini-cli'
  | 'opencode'
  | 'pi'                 // Pi coding agent (~/.pi/agent); MCP via pi-mcp-adapter mcp.json
  | 'dsh'                // DeepSeek Harness (~/.dsh); MCP via cordis.patch.yml
  | 'antigravity-cli'    // Antigravity CLI (agy); ~/.gemini/config + .agents
  // unsupported-mcp agents follow:
  | 'amp' | 'antigravity' | 'deepagents' | 'dexto' | 'firebender'
  | 'github-copilot' | 'kimi-cli' | 'warp' | 'zed' | 'openclaw';

export type Scope = 'global' | 'project';
export type McpFormat = 'json' | 'toml' | 'cordis';
export type CommandLayout = 'grouped' | 'flat-prefixed';

export interface AgentDescriptor {
  id: AgentId;
  globalRoot: string;          // expanded path (~ resolved)
  projectRoot: string;         // path relative to cwd, e.g. ".codebuddy"
  mcpConfigPath?: string;      // relative to root, e.g. "mcp.json" or "config.toml"
  mcpFormat?: McpFormat;
  mcpRootKey?: string;         // for JSON: "mcpServers" or "mcp.servers" (gemini)
  supportsPlugins?: boolean;   // agent supports the plugin system
  pluginsDir?: string;         // relative to root, e.g. "plugins"
  settingsPath?: string;       // relative to root, e.g. "settings.json" (where enabledPlugins lives)
  supportsCommands?: boolean;  // false when slash commands are generated from skills (Antigravity CLI)
  commandsDir?: string;        // relative to root, defaults to "commands"
  commandLayout?: CommandLayout; // grouped: commands/<group>/*.md; flat-prefixed: prompts/<group>-*.md
}

export interface BundledSkillEntry {
  group: string;               // personal/tools/etc.
  name: string;
  path: string;                // relative path inside content repo, e.g. skills/tools/mcp-call
}

export interface PluginEntry {
  name: string;
  path: string;                // relative path inside content repo, e.g. plugins/a2a
}

export interface ExternalRepo {
  name: string;
  url: string;
  skills_dir: string;
}

export interface Manifest {
  version: number;
  skills: { bundled: Record<string, Record<string, { path: string }>>; external_repos_file: string };
  commands: { groups: string[] };
  plugins?: Record<string, { path: string }>;
  mcp: { servers_file: string };
  rules: { files: string[] };
}

export interface McpServersFile {
  mcpServers: Record<string, McpServerConfig>;
}

export interface McpServerConfig {
  // portable JSON: url/command/args/headers/env/disabled/timeout/type/version...
  // Codex TOML on disk uses http_headers instead of headers (mapped in convert.ts)
  [k: string]: unknown;
}

export interface InstalledSkillRecord {
  kind: 'bundled' | 'external';
  sourcePath?: string;         // bundled
  repo?: string;               // external
  repoCommit?: string;         // external
  subPath?: string;            // external
  linkTarget?: string;         // canonical path under .agents/skills/<name>
  sha: string;
  renamedFrom?: string;        // dedup rename 决策记录：原 skill 名
}

export interface InstalledCommandRecord { files: number; sha: string; installedFiles?: string[]; }
export interface InstalledMcpRecord { sha: string; }
export interface InstalledRulesRecord { sha: string; }
export interface InstalledPluginRecord { sourcePath: string; sha: string; }

export interface AgentLockEntry {
  scope: Scope;
  root: string;
  skills: Record<string, InstalledSkillRecord>;
  commands: Record<string, InstalledCommandRecord>;
  mcp: Record<string, InstalledMcpRecord>;
  rules: Record<string, InstalledRulesRecord>;
  plugins?: Record<string, InstalledPluginRecord>;
}

export interface LockFile {
  version: 1;
  extensionsRepo: { url: string; commit: string; fetchedAt: string };
  agents: Record<string, AgentLockEntry>;
}
