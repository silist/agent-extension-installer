import path from 'node:path';
import fs from 'fs-extra';
import type { LockFile, Scope } from '../types.js';
import { canonicalSkillsDir, lockPath } from '../paths.js';
import { readLock, writeLock } from '../lock.js';
import { loadConfig } from '../config.js';
import { commandLayout, commandRoot, getAgent, resolveRoot, listMcpAgents, listPluginAgents } from '../agents/registry.js';
import { readMcpConfig, writeMcpConfig } from '../mcp/io.js';
import { setPluginEnabled } from '../installers/plugin.js';
import {
  pickInstalledAgents, pickInstalledItems, confirmRemove, type RemovableItem,
} from '../interactive/prompts.js';
import { log } from '../util/logger.js';

export interface RemoveOptions { scope: Scope; agents?: string[]; projectRoot?: string; files?: string[]; }

export interface RemoveInteractiveOptions {
  scope: Scope;
  agents?: string[];
  projectRoot?: string;
  yes?: boolean;
}

export async function removeSkill(name: string, opts: RemoveOptions): Promise<void> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const lp = lockPath(opts.scope, projectRoot);
  const cfg = await loadConfig();
  const lock = await readLock(lp);
  const targetAgents = opts.agents ?? Object.keys(lock.agents);
  const canonicalCandidates = new Set<string>();
  const deferredRemovals: string[] = [];

  for (const aid of targetAgents) {
    const entry = lock.agents[aid]; if (!entry) continue;
    const rec = entry.skills[name]; if (!rec) continue;
    const root = resolveRoot(getAgent(aid as any), entry.scope, projectRoot);
    const dest = path.join(root, 'skills', name);
    const canonicalDest = path.join(canonicalSkillsDir(entry.scope, projectRoot, cfg.skillsRoot), name);
    if (!rec.renamedFrom) {
      canonicalCandidates.add(rec.linkTarget ?? canonicalDest);
    }
    delete entry.skills[name];
    if (path.resolve(dest) === path.resolve(canonicalDest)) {
      deferredRemovals.push(dest);
    } else {
      await fs.remove(dest);
    }
    log.success(`removed skill ${name} from ${aid}`);
  }

  const isStillReferenced = (targetPath: string) => {
    const resolvedTarget = path.resolve(targetPath);
    return Object.values(lock.agents).some(e =>
      Object.entries(e.skills).some(([sName, r]) => {
        if (r.renamedFrom) return false;
        const rTarget = r.linkTarget ?? path.join(canonicalSkillsDir(e.scope, projectRoot, cfg.skillsRoot), sName);
        return path.resolve(rTarget) === resolvedTarget;
      }),
    );
  };

  for (const p of [...deferredRemovals, ...canonicalCandidates]) {
    if (!isStillReferenced(p) && await fs.pathExists(p)) {
      await fs.remove(p);
    }
  }
  await writeLock(lp, lock);
}

export async function removeCommandGroup(group: string, opts: RemoveOptions): Promise<void> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const lp = lockPath(opts.scope, projectRoot);
  const lock = await readLock(lp);
  const targets = opts.agents ?? Object.keys(lock.agents);
  for (const aid of targets) {
    const entry = lock.agents[aid]; if (!entry) continue;
    const rec = entry.commands[group]; if (!rec) continue;
    const agent = getAgent(aid as any);
    const root = resolveRoot(agent, entry.scope, projectRoot);
    const cmdRoot = commandRoot(agent, root);
    if (commandLayout(agent) === 'flat-prefixed') {
      if (rec.installedFiles) {
        await Promise.all(rec.installedFiles.map(file => fs.remove(path.join(cmdRoot, file))));
      }
      if (await fs.pathExists(cmdRoot)) {
        const files = await fs.readdir(cmdRoot);
        await Promise.all(
          files
            .filter(file => file.startsWith(`${group}-`) && file.endsWith('.md'))
            .map(file => fs.remove(path.join(cmdRoot, file))),
        );
      }
      await fs.remove(path.join(root, 'commands', group));
    } else {
      await fs.remove(path.join(cmdRoot, group));
    }
    delete entry.commands[group];
    log.success(`removed command-group ${group} from ${aid}`);
  }
  await writeLock(lp, lock);
}

export async function removeMcp(name: string, opts: RemoveOptions): Promise<void> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const lp = lockPath(opts.scope, projectRoot);
  const lock = await readLock(lp);
  const targets = opts.agents ?? listMcpAgents().map(a => a.id);
  for (const aid of targets) {
    const entry = lock.agents[aid]; if (!entry) continue;
    if (!entry.mcp[name]) continue;
    const agent = getAgent(aid as any);
    const root = resolveRoot(agent, entry.scope, projectRoot);
    const cfg = path.join(root, agent.mcpConfigPath!);
    const cur = await readMcpConfig(agent, cfg);
    delete cur.mcpServers[name];
    await writeMcpConfig(agent, cfg, cur);
    delete entry.mcp[name];
    log.success(`removed mcp ${name} from ${aid}`);
  }
  await writeLock(lp, lock);
}

export async function removeRules(opts: RemoveOptions): Promise<void> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const lp = lockPath(opts.scope, projectRoot);
  const lock = await readLock(lp);
  const targets = opts.agents ?? Object.keys(lock.agents);
  for (const aid of targets) {
    const entry = lock.agents[aid]; if (!entry) continue;
    const root = resolveRoot(getAgent(aid as any), entry.scope, projectRoot);
    for (const f of opts.files ?? Object.keys(entry.rules)) {
      if (!entry.rules[f]) continue;
      // Lock keys are manifest-relative paths (e.g. "rules/xxx.md"), but the
      // installer writes only the basename into <root>/rules/.
      await fs.remove(path.join(root, 'rules', path.basename(f)));
      delete entry.rules[f];
      log.success(`removed rules ${f} from ${aid}`);
    }
  }
  await writeLock(lp, lock);
}

export async function removePlugin(name: string, opts: RemoveOptions): Promise<void> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const lp = lockPath(opts.scope, projectRoot);
  const lock = await readLock(lp);
  const targets = opts.agents ?? listPluginAgents().map(a => a.id);
  for (const aid of targets) {
    const entry = lock.agents[aid]; if (!entry) continue;
    if (!entry.plugins || !entry.plugins[name]) continue;
    const agent = getAgent(aid as any);
    const root = resolveRoot(agent, entry.scope, projectRoot);
    // Remove the plugin tree
    if (agent.pluginsDir) {
      await fs.remove(path.join(root, agent.pluginsDir, name));
    }
    // Disable in settings.json
    if (agent.settingsPath) {
      await setPluginEnabled(path.join(root, agent.settingsPath), name, false);
    }
    delete entry.plugins[name];
    log.success(`removed plugin ${name} from ${aid}`);
  }
  await writeLock(lp, lock);
}

const REMOVABLE_KIND_ORDER: RemovableItem['kind'][] = ['skill', 'command', 'mcp', 'rules', 'plugin'];

/** Merge installed items across the given agents into one selectable list per kind/name. */
export function buildRemovableItems(lock: LockFile, agentIds: string[]): RemovableItem[] {
  const byKind = new Map<RemovableItem['kind'], Map<string, { agents: Set<string>; description?: string }>>();
  const add = (kind: RemovableItem['kind'], name: string, aid: string, description?: string) => {
    let items = byKind.get(kind);
    if (!items) { items = new Map(); byKind.set(kind, items); }
    let rec = items.get(name);
    if (!rec) { rec = { agents: new Set() }; items.set(name, rec); }
    rec.agents.add(aid);
    if (rec.description === undefined && description !== undefined) rec.description = description;
  };

  for (const aid of agentIds) {
    const entry = lock.agents[aid]; if (!entry) continue;
    for (const [name, rec] of Object.entries(entry.skills)) {
      add('skill', name, aid, rec.kind === 'external'
        ? `external: ${rec.repo ?? '?'}/${rec.subPath ?? ''}`
        : 'bundled');
    }
    for (const name of Object.keys(entry.commands)) add('command', name, aid);
    for (const name of Object.keys(entry.mcp)) add('mcp', name, aid);
    for (const name of Object.keys(entry.rules)) add('rules', name, aid);
    for (const name of Object.keys(entry.plugins ?? {})) add('plugin', name, aid);
  }

  const out: RemovableItem[] = [];
  for (const kind of REMOVABLE_KIND_ORDER) {
    const items = byKind.get(kind);
    if (!items) continue;
    for (const name of [...items.keys()].sort()) {
      const rec = items.get(name)!;
      out.push({ kind, name, agents: [...rec.agents].sort(), description: rec.description });
    }
  }
  return out;
}

/** Interactive `agent-ext remove`: pick installed items from the lock, then uninstall them. */
export async function runRemove(opts: RemoveInteractiveOptions): Promise<void> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const lp = lockPath(opts.scope, projectRoot);
  const lock = await readLock(lp);

  const available = Object.keys(lock.agents)
    .filter(id => !opts.agents || opts.agents.includes(id))
    .sort();
  if (available.length === 0) {
    log.warn(`Nothing installed for scope "${opts.scope}"${opts.agents ? ` (agents: ${opts.agents.join(', ')})` : ''}.`);
    return;
  }

  const agentIds = opts.agents || available.length === 1
    ? available
    : await pickInstalledAgents(available);

  const items = buildRemovableItems(lock, agentIds);
  if (items.length === 0) {
    log.warn('Nothing installed for the selected agents.');
    return;
  }

  const picked = await pickInstalledItems(items, agentIds.length > 1);
  if (picked.length === 0) {
    log.info('No items selected.');
    return;
  }

  if (!opts.yes && !(await confirmRemove(picked, agentIds))) {
    log.info('Cancelled.');
    return;
  }

  const names = (kind: RemovableItem['kind']) => picked.filter(i => i.kind === kind).map(i => i.name);
  const base: RemoveOptions = { scope: opts.scope, agents: agentIds, projectRoot };
  for (const name of names('skill')) await removeSkill(name, base);
  for (const name of names('command')) await removeCommandGroup(name, base);
  for (const name of names('mcp')) await removeMcp(name, base);
  const files = names('rules');
  if (files.length > 0) await removeRules({ ...base, files });
  for (const name of names('plugin')) await removePlugin(name, base);
}
