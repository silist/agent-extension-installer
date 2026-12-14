import path from 'node:path';
import fs from 'fs-extra';
import type { Scope, AgentDescriptor, McpServerConfig, BundledSkillEntry } from '../types.js';
import { ensureContentRepo } from '../content/repo.js';
import { loadManifest, listBundledSkills, listPlugins } from '../content/manifest.js';
import { loadExternalRepos } from '../content/external.js';
import { resolveRoot, getAgent, commandRoot, commandLayout } from '../agents/registry.js';
import {
  pickAgents, pickScope, pickBundledSkills, pickCommandGroups, pickMcpServers, pickRules, pickPlugins, confirmExternalRepos,
  confirmReview, type ReviewData,
} from '../interactive/prompts.js';
import { browseAndSelectExternal } from '../interactive/browse.js';
import { installBundledSkill, installExternalSkill } from '../installers/skill.js';
import { materializeSkillsRoot } from '../reclaim/materialize.js';
import { installCommandGroup } from '../installers/command.js';
import { installRulesFile } from '../installers/rules.js';
import { installPlugin } from '../installers/plugin.js';
import { installMcpForAgent } from '../installers/mcp.js';
import { readMcpConfig } from '../mcp/io.js';
import { resolvePlaceholders } from '../mcp/placeholder.js';
import { contentRepoDir, lockPath } from '../paths.js';
import { readLock, writeLock, ensureAgentEntry } from '../lock.js';
import { loadConfig } from '../config.js';
import { sha256OfString } from '../util/sha.js';
import { log } from '../util/logger.js';

export interface AddSelections {
  bundled?: string[];           // "group/name" identifiers
  externalPicks?: { repo: string; subPaths: string[] }[];
  commandGroups?: string[];
  mcpServers?: string[];
  rulesFiles?: string[];
  plugins?: string[];           // plugin names
}

export interface AddOptions {
  scope?: Scope;
  agents?: string[];
  yes?: boolean;
  projectRoot?: string;
  selections?: AddSelections;
}

export async function runAdd(opts: AddOptions = {}): Promise<void> {
  log.info('Ensuring content repo is up to date...');
  const repo = await ensureContentRepo();
  log.success(`content repo @ ${repo.commit.slice(0, 8)}`);
  const manifest = await loadManifest();
  const bundledSkills = listBundledSkills(manifest);
  const allPlugins = listPlugins(manifest);
  const externalRepos = await loadExternalRepos();

  const mcpFile = path.join(contentRepoDir(), manifest.mcp.servers_file);
  const mcpAll = (await fs.readJson(mcpFile)) as { mcpServers: Record<string, McpServerConfig> };

  const resolvedAgents = opts.agents ? opts.agents.map(id => getAgent(id as any)) : await pickAgents();
  const scope: Scope = opts.scope ?? await pickScope();
  const projectRoot = opts.projectRoot ?? process.cwd();

  // Read lock early to determine installed state for prompts
  const lpath = lockPath(scope, projectRoot);
  const lock = await readLock(lpath);

  // Collect installed items across all selected agents
  const installedSkillNames = new Set<string>();
  const installedCommandGroups = new Set<string>();
  const installedMcpServers = new Set<string>();
  const installedRulesFiles = new Set<string>();
  const installedPlugins = new Set<string>();
  for (const a of resolvedAgents) {
    const entry = lock.agents[a.id];
    if (entry) {
      for (const name of Object.keys(entry.skills)) installedSkillNames.add(name);
      for (const name of Object.keys(entry.commands)) installedCommandGroups.add(name);
      for (const name of Object.keys(entry.mcp)) installedMcpServers.add(name);
      for (const name of Object.keys(entry.rules)) installedRulesFiles.add(name);
      for (const name of Object.keys(entry.plugins ?? {})) installedPlugins.add(name);
    }
  }

  // Collect selections — loop until user confirms or exits
  let pickedBundled: BundledSkillEntry[] = [];
  let externalSelections: { repo: typeof externalRepos[0]; commit: string; picks: any[] }[] = [];
  let pickedCommandGroups: string[] = [];
  let pickedServers: string[] = [];
  let pickedRulesFiles: string[] = [];
  let pickedPlugins: string[] = [];

  if (opts.selections) {
    // Non-interactive: use provided selections directly, no review loop
    pickedBundled = opts.selections.bundled
      ? bundledSkills.filter(s => opts.selections!.bundled!.includes(`${s.group}/${s.name}`))
      : [];
    for (const ep of (opts.selections.externalPicks ?? [])) {
      const repo = externalRepos.find(r => r.name === ep.repo);
      if (!repo) continue;
      const { ensureExternalRepo: ensure } = await import('../content/external-clone.js');
      const { commit } = await ensure(repo);
      const { listSkillsInRepo } = await import('../content/external-clone.js');
      const candidates = await listSkillsInRepo(repo);
      const picks = candidates.filter(c => ep.subPaths.includes(c.subPath));
      externalSelections.push({ repo, commit, picks });
    }
    pickedCommandGroups = opts.selections.commandGroups ?? [];
    pickedServers = opts.selections.mcpServers ?? [];
    pickedRulesFiles = opts.selections.rulesFiles ?? [];
    pickedPlugins = opts.selections.plugins ?? [];
  } else {
    // Interactive: collect → review → confirm or restart
    let confirmed = false;
    while (!confirmed) {
      pickedBundled = await pickBundledSkills(bundledSkills, installedSkillNames);

      const selectedExternalRepos = await confirmExternalRepos(externalRepos);
      externalSelections = [];
      for (const r of selectedExternalRepos) {
        const sel = await browseAndSelectExternal(r);
        if (sel) externalSelections.push(sel);
      }


      pickedCommandGroups = await pickCommandGroups(manifest.commands.groups, installedCommandGroups);
      pickedServers = await pickMcpServers(Object.keys(mcpAll.mcpServers).sort(), installedMcpServers);
      pickedRulesFiles = await pickRules(manifest.rules.files, installedRulesFiles);
      pickedPlugins = await pickPlugins(allPlugins, installedPlugins);

      confirmed = await confirmReview({
        agents: resolvedAgents,
        scope,
        bundledSkills: pickedBundled,
        externalSelections,
        commandGroups: pickedCommandGroups,
        mcpServers: pickedServers,
        rulesFiles: pickedRulesFiles,
        plugins: pickedPlugins,
      });
      if (!confirmed) {
        log.info('Restarting selection...\n');
      }
    }
  }

  // Apply per agent
  const cfg = await loadConfig();
  lock.extensionsRepo = {
    url: lock.extensionsRepo.url || cfg.extensionsRepoUrl,
    commit: repo.commit,
    fetchedAt: new Date().toISOString(),
  };

  // Resolve MCP placeholders once, using already-installed configs from every
  // selected agent so previously entered tokens are carried forward.
  let resolvedMcpConfigs: Record<string, McpServerConfig> = {};
  if (pickedServers.length > 0) {
    resolvedMcpConfigs = await resolveMcpForAdd(
      resolvedAgents, scope, projectRoot, pickedServers, mcpAll.mcpServers,
    );
  }

  for (const a of resolvedAgents) {
    const root = resolveRoot(a, scope, projectRoot);
    await fs.ensureDir(root);
    const skillsRoot = path.join(root, 'skills');
    const cmdRoot = commandRoot(a, root);
    const rulesRoot = path.join(root, 'rules');
    const entry = ensureAgentEntry(lock, a.id, scope, root);
    await materializeSkillsRoot(entry, skillsRoot, projectRoot, cfg.skillsRoot);

    for (const s of pickedBundled) {
      const rec = await installBundledSkill(s.name, s.path, skillsRoot, { scope, projectRoot, skillsRoot: cfg.skillsRoot });
      entry.skills[s.name] = rec;
      log.step(`[${a.id}] skill ${s.name} (bundled)`);
    }
    for (const sel of externalSelections) {
      for (const c of sel.picks) {
        const rec = await installExternalSkill(c.name, sel.repo.name, c.subPath, sel.commit, skillsRoot, { scope, projectRoot, skillsRoot: cfg.skillsRoot });
        entry.skills[c.name] = rec;
        log.step(`[${a.id}] skill ${c.name} (external:${sel.repo.name})`);
      }
    }
    if (a.supportsCommands === false) {
      if (pickedCommandGroups.length > 0) {
        log.warn(`[${a.id}] skipping commands (generated from skills)`);
      }
    } else {
      for (const g of pickedCommandGroups) {
        const rec = await installCommandGroup(g, cmdRoot, { layout: commandLayout(a) });
        entry.commands[g] = rec;
        log.step(`[${a.id}] command-group ${g}`);
      }
    }
    for (const f of pickedRulesFiles) {
      const rec = await installRulesFile(f, rulesRoot);
      entry.rules[f] = rec;
      log.step(`[${a.id}] rules ${f}`);
    }
    if (pickedPlugins.length > 0) {
      if (a.supportsPlugins) {
        const pluginEntries = allPlugins.filter(p => pickedPlugins.includes(p.name));
        for (const p of pluginEntries) {
          const rec = await installPlugin(p.name, p.path, a, root);
          (entry.plugins ??= {})[p.name] = rec;
          log.step(`[${a.id}] plugin ${p.name}${a.settingsPath ? ` (enabled in ${a.settingsPath})` : ''}`);
        }
      } else {
        log.warn(`[${a.id}] skipping plugins (agent has no plugin support): ${pickedPlugins.join(', ')}`);
      }
    }
    if (a.mcpConfigPath && pickedServers.length > 0) {
      const r = await installMcpForAgent(a, root, resolvedMcpConfigs, () => 'keep');
      // Lock SHA from content repo (placeholder) version so update can detect changes
      for (const n of pickedServers) {
        r.records[n] = { sha: sha256OfString(JSON.stringify(mcpAll.mcpServers[n])) };
      }
      Object.assign(entry.mcp, r.records);
    }
  }
  await writeLock(lpath, lock);
  log.success(`Done. Lock: ${lpath}`);
}

async function resolveMcpForAdd(
  agents: AgentDescriptor[],
  scope: Scope,
  projectRoot: string,
  pickedServers: string[],
  templates: Record<string, McpServerConfig>,
): Promise<Record<string, McpServerConfig>> {
  const mcpAgents = agents.filter(a => a.mcpConfigPath);
  const existingByAgent = new Map<string, Record<string, McpServerConfig>>();
  const mergedExisting: Record<string, McpServerConfig> = {};

  for (const a of mcpAgents) {
    const cfgFile = path.join(resolveRoot(a, scope, projectRoot), a.mcpConfigPath!);
    let servers: Record<string, McpServerConfig> = {};
    if (await fs.pathExists(cfgFile)) {
      servers = (await readMcpConfig(a, cfgFile)).mcpServers;
    }
    existingByAgent.set(a.id, servers);
    Object.assign(mergedExisting, servers);
  }

  // Every selected MCP agent already has every picked server → keep policy
  // would discard any newly resolved tokens, so skip the prompt entirely.
  const allCovered = mcpAgents.length > 0 && pickedServers.every(n =>
    mcpAgents.every(a => existingByAgent.get(a.id)?.[n] !== undefined),
  );
  if (allCovered) return {};

  const selected: Record<string, McpServerConfig> = {};
  for (const n of pickedServers) selected[n] = templates[n];
  return resolvePlaceholders(selected, { existingConfig: mergedExisting, sharedValues: {} });
}
