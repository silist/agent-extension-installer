import type { McpServersFile, McpServerConfig } from '../types.js';

export type ConflictDecision = 'keep' | 'replace' | 'skip';

export interface MergeResult {
  merged: McpServersFile;
  added: string[];
  replaced: string[];
  kept: string[];
  skipped: string[];
  unchanged: string[];
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeys((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

export function mergeJsonServers(
  existing: McpServersFile,
  incoming: Record<string, McpServerConfig>,
  decide: (name: string, existingV: McpServerConfig, incomingV: McpServerConfig) => ConflictDecision,
): MergeResult {
  const merged: McpServersFile = { mcpServers: { ...existing.mcpServers } };
  const added: string[] = [], replaced: string[] = [], kept: string[] = [];
  const skipped: string[] = [], unchanged: string[] = [];

  for (const [name, v] of Object.entries(incoming)) {
    const cur = merged.mcpServers[name];
    if (cur === undefined) {
      merged.mcpServers[name] = v;
      added.push(name);
      continue;
    }
    if (deepEqual(cur, v)) { unchanged.push(name); continue; }
    const d = decide(name, cur, v);
    if (d === 'replace') { merged.mcpServers[name] = v; replaced.push(name); }
    else if (d === 'keep') { kept.push(name); }
    else { skipped.push(name); }
  }
  return { merged, added, replaced, kept, skipped, unchanged };
}

/** Keep only servers whose names are in `allowed`. Existing values are left untouched. */
export function pruneJsonServers(
  existing: McpServersFile,
  allowed: Set<string>,
): { pruned: McpServersFile; removed: string[] } {
  const mcpServers: Record<string, McpServerConfig> = {};
  const removed: string[] = [];
  for (const [name, v] of Object.entries(existing.mcpServers)) {
    if (allowed.has(name)) mcpServers[name] = v;
    else removed.push(name);
  }
  return { pruned: { mcpServers }, removed };
}
