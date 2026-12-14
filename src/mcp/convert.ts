import TOML from '@iarna/toml';
import type { McpServersFile, McpServerConfig } from '../types.js';
import { assertMcpServerName } from '../util/names.js';

export const CODEX_DROPPED_FIELDS = ['disabled', 'timeout', 'type', 'version'];

/** Fields only valid for stdio-type servers — codex rejects them for streamable_http */
const STDIO_ONLY_FIELDS = ['args', 'cwd'];

export function inferTransportType(cfg: McpServerConfig): 'stdio' | 'http' {
  if (cfg.command) return 'stdio';
  if (cfg.url) return 'http';
  return 'http'; // default assumption
}

export type DshMcpConfig = {
  transport: 'stdio' | 'streamable-http';
  serverName: string;
  [k: string]: unknown;
};

/** Convert a portable JSON MCP server into a dsh-mcp-client plugin config. */
export function jsonToDshMcp(serverName: string, cfg: McpServerConfig): DshMcpConfig {
  assertMcpServerName(serverName);
  const transport = inferTransportType(cfg);
  if (transport === 'stdio') {
    const out: DshMcpConfig = {
      transport: 'stdio',
      serverName,
      command: String(cfg.command ?? ''),
    };
    if (Array.isArray(cfg.args) && cfg.args.length > 0) out.args = cfg.args;
    if (isNonEmptyRecord(cfg.env)) out.env = cfg.env;
    if (typeof cfg.cwd === 'string' && cfg.cwd) out.cwd = cfg.cwd;
    if (typeof cfg.timeout === 'number') out.toolCallTimeoutMs = cfg.timeout;
    return out;
  }
  const out: DshMcpConfig = {
    transport: 'streamable-http',
    serverName,
    url: String(cfg.url ?? ''),
  };
  if (isNonEmptyRecord(cfg.headers)) out.headers = cfg.headers;
  if (typeof cfg.timeout === 'number') out.toolCallTimeoutMs = cfg.timeout;
  return out;
}

/** Convert a dsh-mcp-client plugin config back to portable JSON MCP fields. */
export function dshMcpToJson(cfg: Record<string, unknown>): McpServerConfig {
  const out: McpServerConfig = {};
  if (cfg.transport === 'stdio' || cfg.command) {
    if (typeof cfg.command === 'string') out.command = cfg.command;
    if (Array.isArray(cfg.args) && cfg.args.length > 0) out.args = cfg.args;
    if (isNonEmptyRecord(cfg.env)) out.env = cfg.env;
    if (typeof cfg.cwd === 'string' && cfg.cwd) out.cwd = cfg.cwd;
  } else {
    if (typeof cfg.url === 'string') out.url = cfg.url;
    if (isNonEmptyRecord(cfg.headers)) out.headers = cfg.headers;
  }
  if (typeof cfg.toolCallTimeoutMs === 'number') out.timeout = cfg.toolCallTimeoutMs;
  return out;
}

function isNonEmptyRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0;
}

/**
 * Codex streamable HTTP sends `http_headers`. JSON agents (Cursor/CodeBuddy)
 * use `headers`. Codex ignores `headers`, which produces HTTP 401
 * missing_bearer_token.
 */
function remapJsonHeadersToCodex(cleaned: Record<string, unknown>): void {
  const value = (isNonEmptyRecord(cleaned.headers) ? cleaned.headers : undefined)
    ?? (isNonEmptyRecord(cleaned.http_headers) ? cleaned.http_headers : undefined);
  delete cleaned.headers;
  if (value) cleaned.http_headers = value;
  else delete cleaned.http_headers;
}

function remapCodexHeadersToJson(cleaned: Record<string, unknown>): void {
  const value = (isNonEmptyRecord(cleaned.http_headers) ? cleaned.http_headers : undefined)
    ?? (isNonEmptyRecord(cleaned.headers) ? cleaned.headers : undefined);
  delete cleaned.http_headers;
  if (value) cleaned.headers = value;
  else delete cleaned.headers;
}

/** Map on-disk Codex TOML servers back to portable JSON `{url, headers, ...}`. */
export function tomlServersToJson(mcp_servers: Record<string, unknown>): Record<string, McpServerConfig> {
  const mcpServers: Record<string, McpServerConfig> = {};
  for (const [name, cfg] of Object.entries(mcp_servers)) {
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) continue;
    const cleaned: Record<string, unknown> = { ...(cfg as Record<string, unknown>) };
    if (inferTransportType(cleaned as McpServerConfig) === 'http') {
      remapCodexHeadersToJson(cleaned);
    }
    mcpServers[name] = cleaned as McpServerConfig;
  }
  return mcpServers;
}

export function jsonServersToToml(file: McpServersFile): string {
  const root: Record<string, Record<string, McpServerConfig>> = { mcp_servers: {} };
  for (const [name, cfg] of Object.entries(file.mcpServers)) {
    const cleaned: Record<string, unknown> = {};
    const transport = inferTransportType(cfg);
    for (const [k, v] of Object.entries(cfg)) {
      if (CODEX_DROPPED_FIELDS.includes(k)) {
        console.warn(`[codex] dropped unsupported field '${k}' for server '${name}'`);
        continue;
      }
      if (transport === 'http' && STDIO_ONLY_FIELDS.includes(k)) {
        console.warn(`[codex] dropped stdio-only field '${k}' for http server '${name}'`);
        continue;
      }
      cleaned[k] = v;
    }
    if (transport === 'http') remapJsonHeadersToCodex(cleaned);
    root.mcp_servers[name] = cleaned as McpServerConfig;
  }
  return TOML.stringify(root as TOML.JsonMap);
}
