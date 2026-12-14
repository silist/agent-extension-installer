import path from 'node:path';
import fs from 'fs-extra';
import ora from 'ora';
import type { Scope, McpServerConfig } from '../types.js';
import { ensureContentRepo } from '../content/repo.js';
import { ensureExternalRepo } from '../content/external-clone.js';
import { loadManifest } from '../content/manifest.js';
import { canonicalSkillsDir, contentRepoDir, lockPath, externalDir } from '../paths.js';
import { readLock, writeLock } from '../lock.js';
import { loadConfig } from '../config.js';
import { sha256OfDirectory, sha256OfFile, sha256OfString } from '../util/sha.js';
import { copyDir } from '../util/fsx.js';
import { installBundledSkill, installExternalSkill, isSymlinkTo } from '../installers/skill.js';
import { installCommandGroup } from '../installers/command.js';
import { installRulesFile } from '../installers/rules.js';
import { installPlugin, setPluginEnabled } from '../installers/plugin.js';
import { installMcpForAgent } from '../installers/mcp.js';
import { extractPlaceholders, harvestPlaceholderValues, replacePlaceholders, resolvePlaceholders } from '../mcp/placeholder.js';
import { readMcpConfig } from '../mcp/io.js';
import { commandLayout, commandRoot, getAgent, resolveRoot } from '../agents/registry.js';
import { log } from '../util/logger.js';
import { pickStaleSkillsToClean, type StaleSkill } from '../interactive/prompts.js';
import { materializeSkillsRoot } from '../reclaim/materialize.js';

export interface UpdateOptions { scope: Scope; dryRun?: boolean; yes?: boolean; keepMcp?: boolean; projectRoot?: string; }

export async function runUpdate(opts: UpdateOptions): Promise<void> {
  await ensureContentRepo();
  const projectRoot = opts.projectRoot ?? process.cwd();
  const lp = lockPath(opts.scope, projectRoot);
  const lock = await readLock(lp);
  const cfg = await loadConfig();
  const m = await loadManifest();
  const mcpAll = await fs.readJson(path.join(contentRepoDir(), m.mcp.servers_file));

  // Pre-fetch all external repos once (before the agent loop)
  const allRepoNames = new Set<string>();
  for (const entry of Object.values(lock.agents)) {
    for (const rec of Object.values(entry.skills)) {
      if (rec.kind === 'external' && rec.repo) allRepoNames.add(rec.repo);
    }
  }
  const repoResults = new Map<string, Awaited<ReturnType<typeof ensureExternalRepo>>>();
  if (allRepoNames.size > 0) {
    const { loadExternalRepos } = await import('../content/external.js');
    const repos = await loadExternalRepos();
    for (const rn of allRepoNames) {
      const repo = repos.find(r => r.name === rn);
      if (!repo) { log.warn(`unknown external repo ${rn}, skipping`); continue; }
      const spinner = ora(`Pulling external repo ${repo.name}...`).start();
      const r = await ensureExternalRepo(repo);
      if (r.failed) spinner.fail(`${repo.name}: pull failed — ${r.error}`);
      else spinner.succeed(`${repo.name}: ${r.commit.slice(0, 8)}`);
      repoResults.set(rn, r);
    }
  }

  const staleSkills: StaleSkill[] = [];
  const staleCommands: { agentId: string; group: string; installedPath: string }[] = [];
  const staleRules: { agentId: string; file: string; installedPath: string }[] = [];
  const stalePlugins: { agentId: string; name: string; installedPath: string }[] = [];
  // Placeholder values resolved for the first agent are reused for the rest,
  // so the user only enters credentials once per update run.
  const sharedValues: Record<string, string> = {};

  for (const [aid, entry] of Object.entries(lock.agents)) {
    const agent = getAgent(aid as any);
    const root = resolveRoot(agent, entry.scope, projectRoot);
    log.info(`Updating agent ${aid} (${entry.scope}) at ${root}`);
    await materializeSkillsRoot(entry, path.join(root, 'skills'), projectRoot, cfg.skillsRoot);

    // bundled skills
    for (const [name, rec] of Object.entries(entry.skills)) {
      if (rec.kind !== 'bundled' || !rec.sourcePath) continue;
      const src = path.join(contentRepoDir(), rec.sourcePath);
      const skillsRoot = path.join(root, 'skills');
      const dest = path.join(skillsRoot, name);
      if (!(await fs.pathExists(src))) {
        staleSkills.push({
          agentId: aid,
          name,
          kind: 'bundled',
          installedPath: dest,
        });
        continue;
      }
      const newSha = await sha256OfDirectory(src);
      if (rec.renamedFrom) {
        if (newSha !== rec.sha) {
          if (opts.dryRun) { log.warn(`  would re-install bundled skill ${name}`); continue; }
          await copyDir(src, dest);
          const { applyRenameAfterInstall } = await import('../dedup/resolve.js');
          await applyRenameAfterInstall(dest, name);
          rec.sha = newSha;
          log.success(`  re-installed bundled skill ${name} (renamed from ${rec.renamedFrom})`);
        }
        continue;
      }
      const canonicalDest = path.join(canonicalSkillsDir(entry.scope, projectRoot, cfg.skillsRoot), name);
      const needsMigration = !(await fs.pathExists(canonicalDest))
        || !(await isSymlinkTo(dest, canonicalDest))
        || rec.linkTarget !== canonicalDest;
      if (newSha !== rec.sha || needsMigration) {
        if (opts.dryRun) { log.warn(`  would re-install bundled skill ${name}`); continue; }
        const updated = await installBundledSkill(name, rec.sourcePath, skillsRoot, {
          scope: entry.scope,
          projectRoot,
          skillsRoot: cfg.skillsRoot,
        });
        Object.assign(rec, updated);
        log.success(`  re-installed bundled skill ${name}`);
      }
    }
    // external skills — repos already fetched above
    const externalSkillEntries = Object.entries(entry.skills).filter(
      ( [, rec]) => rec.kind === 'external' && !!rec.repo && rec.subPath != null,
    ) as [string, (typeof entry.skills)[string] & { repo: string; subPath: string }][];
    for (const [name, rec] of externalSkillEntries) {
      const r = repoResults.get(rec.repo);
      if (!r) continue;
      const target = path.join(externalDir(rec.repo), rec.subPath);
      if (!(await fs.pathExists(target))) {
        if (rec.renamedFrom) {
          log.warn(`  renamed skill ${name} 的源已不存在，保留本地副本`);
          continue;
        }
        staleSkills.push({
          agentId: aid,
          name,
          kind: 'external',
          repo: rec.repo,
          installedPath: path.join(root, 'skills', name),
          commit: r.commit.slice(0, 8),
        });
        continue;
      }
      const skillsRoot = path.join(root, 'skills');
      const dest = path.join(skillsRoot, name);
      if (rec.renamedFrom) {
        if (r.commit !== rec.repoCommit) {
          if (opts.dryRun) { log.warn(`  would re-link external skill ${name} (commit ${r.commit.slice(0,8)})`); continue; }
          await fs.remove(dest);
          await copyDir(target, dest);
          const { applyRenameAfterInstall } = await import('../dedup/resolve.js');
          await applyRenameAfterInstall(dest, name);
          rec.repoCommit = r.commit;
          rec.sha = await sha256OfDirectory(target);
          log.success(`  updated external skill ${name} (renamed from ${rec.renamedFrom})`);
        }
        continue;
      }
      const canonicalDest = path.join(canonicalSkillsDir(entry.scope, projectRoot, cfg.skillsRoot), name);
      const needsMigration = !(await isSymlinkTo(canonicalDest, target))
        || !(await isSymlinkTo(dest, canonicalDest))
        || rec.linkTarget !== canonicalDest;
      if (r.commit !== rec.repoCommit || needsMigration) {
        if (opts.dryRun) { log.warn(`  would re-link external skill ${name} (commit ${r.commit.slice(0,8)})`); continue; }
        const updated = await installExternalSkill(name, rec.repo, rec.subPath, r.commit, skillsRoot, {
          scope: entry.scope,
          projectRoot,
          skillsRoot: cfg.skillsRoot,
        });
        Object.assign(rec, updated);
        log.success(`  updated external skill ${name}`);
      }
    }
    // commands
    for (const [g, rec] of Object.entries(entry.commands)) {
      const src = path.join(contentRepoDir(), 'commands', g);
      const layout = commandLayout(agent);
      const cmdRoot = commandRoot(agent, root);
      if (!(await fs.pathExists(src))) {
        staleCommands.push({ agentId: aid, group: g, installedPath: path.join(cmdRoot, g) });
        continue;
      }
      const newSha = await sha256OfDirectory(src);
      const missingInstalledFiles = layout === 'flat-prefixed' && rec.installedFiles
        ? (await Promise.all(rec.installedFiles.map(file => fs.pathExists(path.join(cmdRoot, file))))).some(exists => !exists)
        : false;
      const needsLayoutMigration = layout === 'flat-prefixed' && (!rec.installedFiles || missingInstalledFiles);
      if (newSha !== rec.sha || needsLayoutMigration) {
        if (opts.dryRun) { log.warn(`  would re-install command-group ${g}`); continue; }
        const r = await installCommandGroup(g, cmdRoot, {
          layout,
          previousFiles: rec.installedFiles,
        });
        if (layout === 'flat-prefixed') {
          await fs.remove(path.join(root, 'commands', g));
        }
        Object.assign(rec, r);
        log.success(`  re-installed command-group ${g}`);
      }
    }
    // rules
    for (const [f, rec] of Object.entries(entry.rules)) {
      const src = path.join(contentRepoDir(), f);
      if (!(await fs.pathExists(src))) {
        staleRules.push({ agentId: aid, file: f, installedPath: path.join(root, 'rules', path.basename(f)) });
        continue;
      }
      const newSha = await sha256OfFile(src);
      if (newSha !== rec.sha) {
        if (opts.dryRun) { log.warn(`  would re-install rules ${f}`); continue; }
        const r = await installRulesFile(f, path.join(root, 'rules'));
        Object.assign(rec, r);
        log.success(`  re-installed rules ${f}`);
      }
    }
    // plugins
    if (agent.supportsPlugins && entry.plugins) {
      for (const [name, rec] of Object.entries(entry.plugins)) {
        const src = path.join(contentRepoDir(), rec.sourcePath);
        if (!(await fs.pathExists(src))) {
          stalePlugins.push({ agentId: aid, name, installedPath: path.join(root, agent.pluginsDir!, name) });
          continue;
        }
        const newSha = await sha256OfDirectory(src);
        if (newSha !== rec.sha) {
          if (opts.dryRun) { log.warn(`  would re-install plugin ${name}`); continue; }
          const r = await installPlugin(name, rec.sourcePath, agent, root);
          Object.assign(rec, r);
          log.success(`  re-installed plugin ${name}`);
        }
      }
    }
    // mcp
    if (agent.mcpConfigPath && Object.keys(entry.mcp).length > 0) {
      const selected: Record<string, McpServerConfig> = {};
      const changed: string[] = [];
      for (const name of Object.keys(entry.mcp)) {
        if (!mcpAll.mcpServers[name]) continue;
        const sha = sha256OfString(JSON.stringify(mcpAll.mcpServers[name]));
        if (sha !== entry.mcp[name].sha) { selected[name] = mcpAll.mcpServers[name]; changed.push(name); }
      }
      if (changed.length > 0) {
        // Read existing config to know which changed servers are already installed
        const cfgFile = path.join(root, agent.mcpConfigPath);
        let existingConfig: Record<string, McpServerConfig> = {};
        if (await fs.pathExists(cfgFile)) {
          existingConfig = (await readMcpConfig(agent, cfgFile)).mcpServers;
        }

        // Harvest credentials from this agent's already-installed servers. The values feed
        // the replacements below and are shared with later agents. Never prompts, so it is
        // safe during a dry run too.
        harvestPlaceholderValues(selected, existingConfig, sharedValues);

        // Split the changed servers three ways: genuinely new ones, already-installed ones
        // we re-install from upstream, and already-installed ones we leave alone. By default
        // the local config converges with the content repo; `--keep-mcp` preserves it
        // instead. A replacement is only possible when every placeholder in the new config
        // already has a value known locally — otherwise we would have to prompt for a server
        // the user already has configured.
        const newServers: Record<string, McpServerConfig> = {};
        const replacements: Record<string, McpServerConfig> = {};
        const keptByFlag: string[] = [];
        const keptNoCreds: string[] = [];
        for (const [name, cfg] of Object.entries(selected)) {
          if (existingConfig[name] === undefined) { newServers[name] = cfg; continue; }
          if (opts.keepMcp) { keptByFlag.push(name); continue; }
          const replacement = buildReplacement(cfg, sharedValues);
          if (replacement) { replacements[name] = replacement; continue; }
          keptNoCreds.push(name);
        }

        if (opts.dryRun) {
          const added = Object.keys(newServers);
          const replaced = Object.keys(replacements);
          const kept = [...keptByFlag, ...keptNoCreds];
          if (added.length > 0) log.warn(`  would install new mcp server(s): ${added.join(', ')}`);
          if (replaced.length > 0) log.warn(`  would replace mcp server(s): ${replaced.join(', ')}`);
          if (kept.length > 0) log.warn(`  would keep mcp server(s): ${kept.join(', ')}`);
        } else {
          const resolved = await resolvePlaceholders(newServers, { existingConfig, sharedValues });

          // New servers skipped during placeholder resolution → remove from lock
          const skippedMcp = Object.keys(newServers).filter(k => !resolved[k]);
          for (const n of skippedMcp) {
            delete entry.mcp[n];
            log.info(`  removed mcp server "${n}" from lock (skipped during update)`);
          }

          const incoming = { ...resolved, ...replacements };
          const r = await installMcpForAgent(agent, root, incoming, () => (opts.keepMcp ? 'keep' : 'replace'));
          // Record lock SHA for every changed server so update converges. Kept servers
          // get the upstream SHA too (their local config stays, but the change is acknowledged).
          for (const n of changed) {
            if (skippedMcp.includes(n)) continue;
            entry.mcp[n] = { sha: sha256OfString(JSON.stringify(selected[n])) };
          }
          if (keptByFlag.length > 0) log.info(`  kept existing mcp server${keptByFlag.length > 1 ? 's' : ''}: ${keptByFlag.join(', ')} (--keep-mcp)`);
          if (keptNoCreds.length > 0) log.warn(`  kept existing mcp server${keptNoCreds.length > 1 ? 's' : ''}: ${keptNoCreds.join(', ')} (upstream changed, but new credentials are not available locally)`);
          if (r.added.length > 0 || r.replaced.length > 0) log.success(`  re-installed mcp: +${r.added.length} ~${r.replaced.length}`);
        }
      }
    }
  }

  // Clean up stale skills (removed upstream)
  if (staleSkills.length > 0) {
    if (opts.dryRun) {
      for (const s of staleSkills) {
        const label = s.repo ? `${s.name} [${s.agentId}] (${s.repo})` : `${s.name} [${s.agentId}] (bundled)`;
        log.warn(`  would clean stale skill ${label}`);
      }
    } else {
      const toClean = opts.yes ? staleSkills : await pickStaleSkillsToClean(staleSkills);
      for (const s of toClean) {
        const entry = lock.agents[s.agentId];
        if (entry) delete entry.skills[s.name];
        if (await fs.pathExists(s.installedPath)) await fs.remove(s.installedPath);
        const label = s.repo ? `${s.name} [${s.agentId}] (${s.repo})` : `${s.name} [${s.agentId}] (bundled)`;
        log.info(`  cleaned up stale skill ${label}`);
      }
    }
  }

  // Clean up stale command groups (removed upstream)
  for (const { agentId, group, installedPath } of staleCommands) {
    const label = `${group} [${agentId}]`;
    if (opts.dryRun) { log.warn(`  would clean stale command-group ${label}`); continue; }
    const entry = lock.agents[agentId];
    if (entry) delete entry.commands[group];
    if (await fs.pathExists(installedPath)) await fs.remove(installedPath);
    log.info(`  cleaned up stale command-group ${label}`);
  }

  // Clean up stale rules (removed upstream)
  for (const { agentId, file, installedPath } of staleRules) {
    const label = `${file} [${agentId}]`;
    if (opts.dryRun) { log.warn(`  would clean stale rules ${label}`); continue; }
    const entry = lock.agents[agentId];
    if (entry) delete entry.rules[file];
    if (await fs.pathExists(installedPath)) await fs.remove(installedPath);
    log.info(`  cleaned up stale rules ${label}`);
  }

  // Clean up stale plugins (removed upstream): remove tree + disable in settings
  for (const { agentId, name, installedPath } of stalePlugins) {
    const label = `${name} [${agentId}]`;
    if (opts.dryRun) { log.warn(`  would clean stale plugin ${label}`); continue; }
    const entry = lock.agents[agentId];
    const agent = getAgent(agentId as any);
    if (entry?.plugins) delete entry.plugins[name];
    if (await fs.pathExists(installedPath)) await fs.remove(installedPath);
    if (entry && agent.settingsPath) {
      await setPluginEnabled(path.join(resolveRoot(agent, entry.scope, projectRoot), agent.settingsPath), name, false);
    }
    log.info(`  cleaned up stale plugin ${label}`);
  }

  lock.extensionsRepo.commit = (await ensureContentRepo()).commit;
  lock.extensionsRepo.fetchedAt = new Date().toISOString();
  if (!opts.dryRun) await writeLock(lp, lock);
  log.success(opts.dryRun ? 'Dry-run complete' : 'Update complete');
}

/**
 * Build the config to write for an already-installed server, filling every placeholder from
 * values already known locally (`values` comes from `harvestPlaceholderValues` run against
 * this agent's installed config). Returns null when a placeholder has no local value, so the
 * caller keeps the installed server rather than prompting for one the user already has.
 */
function buildReplacement(cfg: McpServerConfig, values: Record<string, string>): McpServerConfig | null {
  const unresolved = extractPlaceholders({ cfg }).some(p => values[p.placeholder] === undefined);
  return unresolved ? null : replacePlaceholders({ cfg }, values).cfg;
}
