import type { McpServerConfig } from '../types.js';
import { input, select } from '@inquirer/prompts';
import { log } from '../util/logger.js';

const PLACEHOLDER_RE = /<YOUR_[A-Z_]+_HERE>/g;

interface PlaceholderInfo {
  /** Placeholder string such as "<YOUR_TOKEN_HERE>" */
  placeholder: string;
  /** Which servers contain this placeholder */
  servers: string[];
}

/**
 * Recursively collect placeholder strings and the servers that contain them.
 */
function collectPlaceholders(
  configs: Record<string, McpServerConfig>,
): PlaceholderInfo[] {
  const map = new Map<string, string[]>();
  for (const [name, config] of Object.entries(configs)) {
    scanForPlaceholders(config, map, name);
  }
  return [...map.entries()].map(([placeholder, servers]) => ({ placeholder, servers }));
}

function scanForPlaceholders(
  value: unknown,
  map: Map<string, string[]>,
  server: string,
): void {
  if (typeof value === 'string') {
    const matches = value.matchAll(PLACEHOLDER_RE);
    for (const m of matches) {
      const ph = m[0];
      const list = map.get(ph);
      if (list) {
        if (!list.includes(server)) list.push(server);
      } else {
        map.set(ph, [server]);
      }
    }
  } else if (Array.isArray(value)) {
    for (const item of value) scanForPlaceholders(item, map, server);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      scanForPlaceholders(v, map, server);
    }
  }
}

/**
 * Extract all unique placeholder strings and the servers that use them.
 * Returns empty array if no placeholders found.
 */
export function extractPlaceholders(
  configs: Record<string, McpServerConfig>,
): PlaceholderInfo[] {
  return collectPlaceholders(configs);
}

/**
 * Deep-replace all placeholder strings in the configs with their resolved values.
 * Returns a new object (shallow clone of the outer map, new objects for affected configs).
 */
export function replacePlaceholders(
  configs: Record<string, McpServerConfig>,
  values: Record<string, string>,
): Record<string, McpServerConfig> {
  const result: Record<string, McpServerConfig> = {};
  for (const [name, config] of Object.entries(configs)) {
    result[name] = deepReplace(config, values) as McpServerConfig;
  }
  return result;
}

function deepReplace(value: unknown, values: Record<string, string>): unknown {
  if (typeof value === 'string') {
    let replaced = value;
    for (const [ph, val] of Object.entries(values)) {
      replaced = replaced.replace(new RegExp(escapeRE(ph), 'g'), val);
    }
    return replaced;
  }
  if (Array.isArray(value)) {
    return value.map(v => deepReplace(v, values));
  }
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = deepReplace(v, values);
    }
    return result;
  }
  return value;
}

function escapeRE(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\<>]/g, '\\$&');
}

/**
 * Check if any configs contain placeholder values.
 */
export function hasPlaceholders(configs: Record<string, McpServerConfig>): boolean {
  return extractPlaceholders(configs).length > 0;
}

export interface ResolveOptions {
  /**
   * Existing installed config (this agent, or merged from all selected agents on add).
   * When a server's new config from the content repo contains a placeholder,
   * we look at the same key path in the existing config — if the existing value
   * is NOT a placeholder, we carry it forward. Also tries other installed servers
   * that share the same path/structure, so a new server can reuse an existing token.
   */
  existingConfig?: Record<string, McpServerConfig>;
  /** Whether to prompt interactively for unresolved values. Default: true */
  interactive?: boolean;
  /**
   * Cache of already-resolved placeholder values (placeholder → real value), shared
   * across resolvePlaceholders calls. Pass the same object across agents in one update
   * run so a value entered once is reused instead of re-prompting per agent.
   * Mutated by resolvePlaceholders.
   */
  sharedValues?: Record<string, string>;
}

/**
 * Resolve placeholders in MCP server configs.
 *
 * 1. Reuse values already resolved earlier in this run (`sharedValues`).
 * 2. Carry forward existing non-placeholder values from the installed config
 *    (same server, then any other installed server with a matching path;
 *    supports values embedded in a surrounding string such as `Bearer <YOUR_*_HERE>`).
 * 3. For unresolved placeholders: prompt user interactively.
 * 4. Return resolved configs ready for installation.
 */
export async function resolvePlaceholders(
  configs: Record<string, McpServerConfig>,
  opts: ResolveOptions = {},
): Promise<Record<string, McpServerConfig>> {
  const allPH = extractPlaceholders(configs);
  if (allPH.length === 0) return configs;

  const values: Record<string, string> = {};
  let hasPending = false;

  for (const { placeholder: ph, servers } of allPH) {
    let resolved = false;

    // 0) Reuse a value already resolved earlier in this run (e.g. another agent)
    const shared = opts.sharedValues?.[ph];
    if (shared) {
      values[ph] = shared;
      resolved = true;
      continue;
    }

    // 1) Try to carry forward from existing (installed) config
    if (opts.existingConfig) {
      const harvested = harvestPlaceholder(ph, servers, configs, opts.existingConfig);
      if (harvested) {
        values[ph] = harvested.value;
        if (opts.sharedValues) opts.sharedValues[ph] = harvested.value;
        log.info(`MCP "${harvested.from}": resolved "${ph}" from existing config`);
        resolved = true;
      }
    }

    if (!resolved) {
      hasPending = true;
    }
  }

  // 2) Prompt for unresolved
  if (hasPending) {
    if (opts.interactive === false) {
      const pending = allPH
        .filter(p => !values[p.placeholder])
        .map(p => `"${p.placeholder}"`)
        .join(', ');
      throw new Error(
        `MCP config contains unresolved placeholders: ${pending}. Run interactively to provide values.`,
      );
    }

    // Work on a copy so deletions don't affect the caller
    const remaining = { ...configs };

    log.warn('\nSome MCP servers require your credentials (found placeholder tokens):');
    for (const { placeholder: ph, servers } of allPH) {
      if (values[ph]) continue;

      log.info(`  ${ph} — used by: ${servers.join(', ')}`);
      const choices: { name: string; value: string }[] = [
        { name: 'Enter value (same for all servers)', value: 'enter-all' },
      ];
      if (servers.length > 1) {
        choices.push({ name: 'Enter different values per server', value: 'enter-per-server' });
      }
      choices.push({ name: 'Skip this placeholder (affected servers will not be installed)', value: 'skip' });

      const action = await select({
        message: `"${ph}" — what to do?`,
        default: 'enter-all',
        choices,
      });

      if (action === 'enter-all') {
        values[ph] = await input({
          message: `Enter value for "${ph}":`,
          required: true,
        });
        if (opts.sharedValues) opts.sharedValues[ph] = values[ph];
      } else if (action === 'enter-per-server') {
        for (const s of servers) {
          if (!remaining[s]) continue;
          const val = await input({
            message: `Enter value for "${ph}" in server "${s}":`,
            required: true,
          });
          remaining[s] = deepReplace(remaining[s], { [ph]: val }) as McpServerConfig;
        }
      } else {
        log.info(`  skipping servers: ${servers.join(', ')}`);
        for (const s of servers) {
          delete remaining[s];
        }
      }
    }

    return replacePlaceholders(remaining, values);
  }

  return replacePlaceholders(configs, values);
}

/**
 * Pull a real value for `placeholder` out of already-installed MCP configs.
 * Prefers the same server name, then any other installed server whose structure
 * matches the content-repo template (so a new server can reuse an existing token).
 */
function harvestPlaceholder(
  placeholder: string,
  servers: string[],
  configs: Record<string, McpServerConfig>,
  existingConfig: Record<string, McpServerConfig>,
): { value: string; from: string } | null {
  for (const server of servers) {
    const value = extractFromExisting(existingConfig[server], configs[server], placeholder);
    if (value) return { value, from: server };
  }
  for (const [exName, exCfg] of Object.entries(existingConfig)) {
    for (const server of servers) {
      if (exName === server) continue;
      const value = extractFromExisting(exCfg, configs[server], placeholder);
      if (value) return { value, from: exName };
    }
  }
  return null;
}

/**
 * Harvest whatever placeholder values can be recovered from an installed config
 * without prompting. Mutates `sharedValues` when provided.
 */
export function harvestPlaceholderValues(
  configs: Record<string, McpServerConfig>,
  existingConfig: Record<string, McpServerConfig>,
  sharedValues?: Record<string, string>,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const { placeholder: ph, servers } of extractPlaceholders(configs)) {
    if (sharedValues?.[ph]) {
      values[ph] = sharedValues[ph];
      continue;
    }
    const harvested = harvestPlaceholder(ph, servers, configs, existingConfig);
    if (!harvested) continue;
    values[ph] = harvested.value;
    if (sharedValues) sharedValues[ph] = harvested.value;
  }
  return values;
}

function extractFromExisting(
  existing: McpServerConfig | undefined,
  newConfig: McpServerConfig | undefined,
  placeholder: string,
): string | null {
  if (!existing || !newConfig) return null;
  return walkCorresponding(existing, newConfig, placeholder);
}

function walkCorresponding(
  existing: unknown,
  template: unknown,
  placeholder: string,
): string | null {
  if (typeof template === 'string') {
    return extractPlaceholderValue(template, existing, placeholder);
  }
  if (Array.isArray(template) && Array.isArray(existing)) {
    for (let i = 0; i < template.length; i++) {
      const r = walkCorresponding(existing[i], template[i], placeholder);
      if (r !== null) return r;
    }
    return null;
  }
  if (template && typeof template === 'object' && existing && typeof existing === 'object') {
    const t = template as Record<string, unknown>;
    const e = existing as Record<string, unknown>;
    for (const key of Object.keys(t)) {
      const r = walkCorresponding(e[key], t[key], placeholder);
      if (r !== null) return r;
    }
    return null;
  }
  return null;
}

/**
 * Template is a content-repo string that contains `placeholder` (either the whole
 * string or embedded, e.g. "Bearer <YOUR_TOKEN_HERE>"). Existing is the installed
 * value at the same path. Returns the real token, or null if it cannot be recovered.
 */
function extractPlaceholderValue(
  template: string,
  existing: unknown,
  placeholder: string,
): string | null {
  if (typeof existing !== 'string') return null;
  if (!template.includes(placeholder)) return null;
  if (isPlaceholder(existing)) return null;

  if (template === placeholder) return existing;

  const pattern = template.split(placeholder).map(escapeRE).join('([\\s\\S]*)');
  const m = existing.match(new RegExp(`^${pattern}$`));
  if (!m || m[1] === undefined || m[1] === '') return null;
  const captured = m[1];
  if (isPlaceholder(captured)) return null;
  for (let i = 2; i < m.length; i++) {
    if (m[i] !== captured) return null;
  }
  return captured;
}

function isPlaceholder(value: string): boolean {
  PLACEHOLDER_RE.lastIndex = 0;
  return PLACEHOLDER_RE.test(value);
}
