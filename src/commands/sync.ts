import path from 'node:path';
import fs from 'fs-extra';
import { checkbox, select } from '@inquirer/prompts';
import type { Scope, AgentDescriptor, AgentLockEntry, InstalledSkillRecord } from '../types.js';
import { getAgent, resolveRoot, listAgents } from '../agents/registry.js';
import { lockPath } from '../paths.js';
import { readLock, writeLock, ensureAgentEntry } from '../lock.js';
import { copyDir, symlink } from '../util/fsx.js';
import { sha256OfDirectory, sha256OfFile, sha256OfString } from '../util/sha.js';
import { installMcpForAgent } from '../installers/mcp.js';
import { setPluginEnabled } from '../installers/plugin.js';
import { readMcpConfig } from '../mcp/io.js';
import { log } from '../util/logger.js';

export type SyncType = 'skill' | 'mcp' | 'rules' | 'plugin';
const ALL_TYPES: SyncType[] = ['skill', 'mcp', 'rules', 'plugin'];

export interface SyncOptions {
  from?: string;          // source agent id
  to?: string;            // target agent id
  scope?: Scope;
  types?: SyncType[];     // subset of skill/mcp/rules/plugin
  yes?: boolean;
  projectRoot?: string;
}

/**
 * Sync a source agent's installed tools (skill / mcp / rules / plugin) into a
 * target agent. Files are copied directly from the source agent's root, so sync
 * does not depend on the content repo or external skill repos being available.
 * The target agent's lock entry is updated to reflect what was synced.
 */
export async function runSync(opts: SyncOptions = {}): Promise<void> {
  const scope: Scope = opts.scope ?? 'global';
  const projectRoot = opts.projectRoot ?? process.cwd();

  const fromId = opts.from ?? await pickAgent('Select SOURCE agent (sync FROM)');
  const toId = opts.to ?? await pickAgent('Select TARGET agent (sync TO)');
  if (fromId === toId) {
    log.warn('source and target are the same agent; nothing to do');
    return;
  }

  const types = opts.types ?? await pickSyncTypes();

  const from = getAgent(fromId as any);
  const to = getAgent(toId as any);
  const fromRoot = resolveRoot(from, scope, projectRoot);
  const toRoot = resolveRoot(to, scope, projectRoot);

  if (!(await fs.pathExists(fromRoot))) {
    log.error(`source agent dir not found: ${fromRoot}`);
    return;
  }

  const lp = lockPath(scope, projectRoot);
  const lock = await readLock(lp);
  const fromEntry = lock.agents[from.id];
  const toEntry = ensureAgentEntry(lock, to.id, scope, toRoot);

  log.info(`syncing ${from.id} → ${to.id} (${scope}): ${types.join(', ') || '(nothing)'}`);

  if (types.includes('skill')) await syncSkills(fromRoot, toRoot, fromEntry, toEntry);
  if (types.includes('rules')) await syncRules(fromRoot, toRoot, toEntry);
  if (types.includes('plugin')) await syncPlugins(from, to, fromRoot, toRoot, fromEntry, toEntry);
  if (types.includes('mcp')) await syncMcp(from, to, fromRoot, toRoot, fromEntry, toEntry);

  await writeLock(lp, lock);
  log.success(`Done. Synced ${from.id} → ${to.id}. Lock: ${lp}`);
}

async function pickAgent(message: string): Promise<string> {
  const all = listAgents();
  return select({
    message,
    choices: all.map(a => ({ name: a.id, value: a.id })),
    pageSize: 30,
  });
}

async function pickSyncTypes(): Promise<SyncType[]> {
  const picked = await checkbox({
    message: 'Select tool types to sync',
    choices: ALL_TYPES.map(t => ({ name: t, value: t, checked: true })),
    required: true,
    pageSize: 30,
  });
  return picked as SyncType[];
}

/** Copy every skill under <fromRoot>/skills into <toRoot>/skills. External skills
 *  (symlinks) are re-linked to the same external target; bundled skills are copied. */
async function syncSkills(
  fromRoot: string,
  toRoot: string,
  fromEntry: AgentLockEntry | undefined,
  toEntry: AgentLockEntry,
): Promise<void> {
  const srcDir = path.join(fromRoot, 'skills');
  if (!(await fs.pathExists(srcDir))) { log.info('  no skills to sync'); return; }
  await fs.ensureDir(path.join(toRoot, 'skills'));
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  let count = 0;
  for (const e of entries) {
    const name = e.name;
    // Skip dotfiles and macOS/IDE junk that may sit alongside real skills
    // (e.g. .git, .DS_Store, __MACOSX from an unzipped archive).
    if (name.startsWith('.') || name.startsWith('__')) continue;
    const src = path.join(srcDir, name);
    const dest = path.join(toRoot, 'skills', name);

    // Only treat entries that resolve to a dir containing SKILL.md as skills.
    // fs.stat follows symlinks, so a broken/dangling symlink throws and is
    // skipped here instead of crashing the whole sync.
    try {
      const st = await fs.stat(src);
      if (!st.isDirectory()) continue;
      if (!(await fs.pathExists(path.join(src, 'SKILL.md')))) {
        log.warn(`  skipping ${name} (no SKILL.md, not a skill)`);
        continue;
      }
    } catch {
      log.warn(`  skipping skill ${name} (broken or missing source)`);
      continue;
    }

    try {
      const rec = fromEntry?.skills[name];
      if (rec?.linkTarget && !rec.renamedFrom && await fs.pathExists(rec.linkTarget)) {
        if (path.resolve(dest) !== path.resolve(rec.linkTarget)) {
          await symlink(rec.linkTarget, dest);
        }
        toEntry.skills[name] = { ...rec } as InstalledSkillRecord;
      } else {
        await copyDir(src, dest);
        // Preserve the source's bundled provenance so a later `update` can track
        // this copy against the content repo instead of silently skipping it.
        toEntry.skills[name] = {
          kind: 'bundled',
          sha: await sha256OfDirectory(dest),
          ...(rec?.kind === 'bundled' && rec.sourcePath ? { sourcePath: rec.sourcePath } : {}),
          ...(rec?.renamedFrom ? { renamedFrom: rec.renamedFrom } : {}),
        };
      }
      log.step(`skill ${name}`);
      count++;
    } catch (err) {
      log.warn(`  failed to sync skill ${name}: ${(err as Error).message}`);
    }
  }
  log.info(`  synced ${count} skill(s)`);
}

/** Copy every file under <fromRoot>/rules into <toRoot>/rules. */
async function syncRules(
  fromRoot: string,
  toRoot: string,
  toEntry: AgentLockEntry,
): Promise<void> {
  const srcDir = path.join(fromRoot, 'rules');
  if (!(await fs.pathExists(srcDir))) { log.info('  no rules to sync'); return; }
  const destDir = path.join(toRoot, 'rules');
  await fs.ensureDir(destDir);
  const files = await fs.readdir(srcDir, { withFileTypes: true });
  let count = 0;
  for (const f of files) {
    if (!f.isFile()) continue;
    if (f.name.startsWith('.')) continue; // skip .DS_Store and similar
    const src = path.join(srcDir, f.name);
    const dest = path.join(destDir, f.name);
    try {
      await fs.copy(src, dest, { overwrite: true });
      // Lock key matches the manifest convention: "rules/<basename>"
      toEntry.rules[`rules/${f.name}`] = { sha: await sha256OfFile(dest) };
      log.step(`rules ${f.name}`);
      count++;
    } catch (err) {
      log.warn(`  failed to sync rules ${f.name}: ${(err as Error).message}`);
    }
  }
  log.info(`  synced ${count} rules file(s)`);
}

/** Copy plugin trees from <fromRoot>/<pluginsDir> into the target agent and enable
 *  them in the target's settings.json. Skips if the target has no plugin support. */
async function syncPlugins(
  from: AgentDescriptor,
  to: AgentDescriptor,
  fromRoot: string,
  toRoot: string,
  fromEntry: AgentLockEntry | undefined,
  toEntry: AgentLockEntry,
): Promise<void> {
  if (!to.supportsPlugins || !to.pluginsDir) {
    log.warn(`  target ${to.id} has no plugin support; skipping plugins`);
    return;
  }
  if (!from.pluginsDir) { log.info('  source has no plugin dir; skipping plugins'); return; }
  const srcDir = path.join(fromRoot, from.pluginsDir);
  if (!(await fs.pathExists(srcDir))) { log.info('  no plugins to sync'); return; }
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  let count = 0;
  for (const e of entries) {
    const name = e.name;
    if (name.startsWith('.') || name.startsWith('__')) continue; // skip junk
    const src = path.join(srcDir, name);
    const dest = path.join(toRoot, to.pluginsDir, name);

    // Only treat dirs containing plugin.json as plugins; skip broken symlinks.
    try {
      const st = await fs.stat(src);
      if (!st.isDirectory()) continue;
      if (!(await fs.pathExists(path.join(src, 'plugin.json')))) {
        log.warn(`  skipping ${name} (no plugin.json, not a plugin)`);
        continue;
      }
    } catch {
      log.warn(`  skipping plugin ${name} (broken or missing source)`);
      continue;
    }

    try {
      await copyDir(src, dest);
      if (to.settingsPath) {
        await setPluginEnabled(path.join(toRoot, to.settingsPath), name, true);
      }
      const base = fromEntry?.plugins?.[name];
      (toEntry.plugins ??= {})[name] = {
        sourcePath: base?.sourcePath ?? path.join(to.pluginsDir, name),
        sha: await sha256OfDirectory(dest),
      };
      log.step(`plugin ${name}`);
      count++;
    } catch (err) {
      log.warn(`  failed to sync plugin ${name}: ${(err as Error).message}`);
    }
  }
  log.info(`  synced ${count} plugin(s)`);
}

/** Read MCP servers from the source agent's config and merge them into the target
 *  agent's config (replace on conflict, so the target matches the source for the
 *  synced servers). Existing target servers not present in the source are left as-is. */
async function syncMcp(
  from: AgentDescriptor,
  to: AgentDescriptor,
  fromRoot: string,
  toRoot: string,
  fromEntry: AgentLockEntry | undefined,
  toEntry: AgentLockEntry,
): Promise<void> {
  if (!from.mcpConfigPath || !from.mcpFormat) { log.info('  source has no MCP config; skipping'); return; }
  if (!to.mcpConfigPath) { log.warn(`  target ${to.id} has no MCP support; skipping`); return; }
  const fromCfg = path.join(fromRoot, from.mcpConfigPath);
  if (!(await fs.pathExists(fromCfg))) { log.info('  no MCP config to sync'); return; }

  try {
    const srcServers = (await readMcpConfig(from, fromCfg)).mcpServers;
    const names = Object.keys(srcServers);
    if (names.length === 0) { log.info('  no MCP servers to sync'); return; }

    const result = await installMcpForAgent(to, toRoot, srcServers, () => 'replace');
    // Record all synced servers in the lock; reuse the source's SHA when available so
    // `update` won't churn (it compares against the content-repo placeholder SHA).
    for (const n of names) {
      const sha = fromEntry?.mcp?.[n]?.sha ?? sha256OfString(JSON.stringify(srcServers[n]));
      toEntry.mcp[n] = { sha };
    }
    log.info(`  mcp: +${result.added.length} ~${result.replaced.length} =${result.kept.length} ✓${result.unchanged.length}`);
  } catch (err) {
    log.warn(`  failed to sync mcp: ${(err as Error).message}`);
  }
}
