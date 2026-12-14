import path from 'node:path';
import fs from 'fs-extra';
import { confirm } from '@inquirer/prompts';
import type { Scope, McpServerConfig } from '../types.js';
import { ensureContentRepo } from '../content/repo.js';
import { ensureExternalRepo } from '../content/external-clone.js';
import { loadExternalRepos } from '../content/external.js';
import { loadManifest } from '../content/manifest.js';
import { contentRepoDir, lockPath } from '../paths.js';
import { readLock } from '../lock.js';
import { loadConfig } from '../config.js';
import { getAgent, resolveRoot } from '../agents/registry.js';
import { readMcpConfig, writeMcpConfig } from '../mcp/io.js';
import { pruneJsonServers } from '../mcp/merge.js';
import { installMcpForAgent } from '../installers/mcp.js';
import { log } from '../util/logger.js';
import {
  defaultExtraSkillRoots,
  EXTRA_ROOT_README,
  isSkippedName,
  unmanagedNames,
} from '../reclaim/scan.js';
import { materializeSkillsRoot, reinstallLockedSkill } from '../reclaim/materialize.js';

export interface ReclaimOptions {
  scope: Scope;
  agents?: string[];
  dryRun?: boolean;
  yes?: boolean;
  projectRoot?: string;
  extraSkillRoots?: string[];
  skipExtraRoots?: boolean;
  /** Keep skills, extra roots, and MCP servers that are not in the lock.
   *  Still fixes skills-dir symlinks and restores missing lock skills/MCP. */
  keepUnmanaged?: boolean;
}

export interface ReclaimReport {
  agents: Record<string, {
    brokeSymlink?: string;
    removedSkills: string[];
    reinstalledSkills: string[];
    removedMcp: string[];
  }>;
  extraRoots: Record<string, string[]>;
}

async function listDirNames(dir: string): Promise<string[]> {
  if (!(await fs.pathExists(dir))) return [];
  const st = await fs.lstat(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) return [];
  return fs.readdir(dir);
}

async function emptyExtraSkillRoot(dir: string, dryRun: boolean): Promise<string[]> {
  const names = (await listDirNames(dir)).filter(n => !isSkippedName(n));
  if (dryRun) return names;
  await fs.ensureDir(dir);
  for (const n of names) await fs.remove(path.join(dir, n));
  const lockFile = path.join(path.dirname(dir), '.skill-lock.json');
  if (await fs.pathExists(lockFile)) await fs.remove(lockFile);
  await fs.outputFile(path.join(dir, 'README.md'), EXTRA_ROOT_README);
  await fs.outputFile(path.join(dir, '.managed-by-agent-ext'), `emptied ${new Date().toISOString()}\n`);
  return names;
}

export async function runReclaim(opts: ReclaimOptions): Promise<ReclaimReport> {
  await ensureContentRepo();
  const projectRoot = opts.projectRoot ?? process.cwd();
  const lp = lockPath(opts.scope, projectRoot);
  const cfg = await loadConfig();
  const lock = await readLock(lp);
  const agentIds = opts.agents ?? Object.keys(lock.agents);
  const extraRoots = (opts.skipExtraRoots || opts.keepUnmanaged)
    ? []
    : (opts.extraSkillRoots ?? defaultExtraSkillRoots());

  const report: ReclaimReport = { agents: {}, extraRoots: {} };

  const allRepoNames = new Set<string>();
  for (const aid of agentIds) {
    const entry = lock.agents[aid];
    if (!entry) continue;
    for (const rec of Object.values(entry.skills)) {
      if (rec.kind === 'external' && rec.repo) allRepoNames.add(rec.repo);
    }
  }
  if (allRepoNames.size > 0) {
    const repos = await loadExternalRepos();
    for (const rn of allRepoNames) {
      const repo = repos.find(r => r.name === rn);
      if (!repo) { log.warn(`unknown external repo ${rn}, skip clone`); continue; }
      const r = await ensureExternalRepo(repo);
      if (r.failed) log.warn(`${rn}: pull failed — ${r.error}`);
    }
  }

  const m = await loadManifest();
  const mcpAll = await fs.readJson(path.join(contentRepoDir(), m.mcp.servers_file));

  for (const aid of agentIds) {
    const entry = lock.agents[aid];
    if (!entry) { log.warn(`agent ${aid} not in lock, skip`); continue; }
    const agent = getAgent(aid as any);
    const root = resolveRoot(agent, entry.scope, projectRoot);
    const skillsRoot = path.join(root, 'skills');
    const agentReport: ReclaimReport['agents'][string] = {
      removedSkills: [],
      reinstalledSkills: [],
      removedMcp: [],
    };
    report.agents[aid] = agentReport;

    log.info(`Reclaiming ${aid} at ${root}`);

    if (opts.dryRun) {
      try {
        const st = await fs.lstat(skillsRoot);
        if (st.isSymbolicLink()) {
          const target = await fs.readlink(skillsRoot);
          agentReport.brokeSymlink = target;
          log.warn(`  would replace skills symlink → ${target} and re-install ${Object.keys(entry.skills).length} lock skills`);
        }
      } catch { /* missing skills dir is fine */ }
    } else {
      const mat = await materializeSkillsRoot(entry, skillsRoot, projectRoot, cfg.skillsRoot);
      if (mat.brokeSymlink) {
        agentReport.brokeSymlink = mat.previousTarget;
        agentReport.reinstalledSkills.push(...mat.reinstalled);
      }
    }

    const diskNames = await listDirNames(skillsRoot);
    const unmanaged = unmanagedNames(diskNames, Object.keys(entry.skills));
    if (unmanaged.length > 0 && opts.keepUnmanaged) {
      log.info(`  keeping unmanaged skills: ${unmanaged.join(', ')}`);
    } else if (unmanaged.length > 0) {
      if (opts.dryRun) {
        log.warn(`  would remove unmanaged skills: ${unmanaged.join(', ')}`);
        agentReport.removedSkills.push(...unmanaged);
      } else {
        for (const n of unmanaged) {
          await fs.remove(path.join(skillsRoot, n));
          agentReport.removedSkills.push(n);
          log.success(`  removed unmanaged skill ${n}`);
        }
      }
    }

    if (!opts.dryRun) {
      for (const [name, rec] of Object.entries(entry.skills)) {
        const dest = path.join(skillsRoot, name);
        if (await fs.pathExists(dest)) continue;
        try {
          await reinstallLockedSkill(name, rec, skillsRoot, { scope: entry.scope, projectRoot, skillsRoot: cfg.skillsRoot });
          agentReport.reinstalledSkills.push(name);
          log.success(`  re-installed missing skill ${name}`);
        } catch (e) {
          log.warn(`  failed to re-install ${name}: ${(e as Error).message}`);
        }
      }
    }

    if (agent.mcpConfigPath) {
      const cfgFile = path.join(root, agent.mcpConfigPath);
      const cur = await readMcpConfig(agent, cfgFile);
      const allowed = new Set(Object.keys(entry.mcp));
      const { pruned, removed } = pruneJsonServers(cur, allowed);
      if (removed.length > 0 && opts.keepUnmanaged) {
        log.info(`  keeping unmanaged mcp: ${removed.join(', ')}`);
      } else if (removed.length > 0) {
        if (opts.dryRun) {
          log.warn(`  would remove unmanaged mcp: ${removed.join(', ')}`);
          agentReport.removedMcp.push(...removed);
        } else {
          await writeMcpConfig(agent, cfgFile, pruned);
          agentReport.removedMcp.push(...removed);
          log.success(`  pruned mcp: ${removed.join(', ')}`);
        }
      }
      if (!opts.dryRun && allowed.size > 0) {
        const selected: Record<string, McpServerConfig> = {};
        const after = (await readMcpConfig(agent, cfgFile)).mcpServers;
        for (const name of allowed) {
          if (after[name]) continue;
          if (mcpAll.mcpServers?.[name]) selected[name] = mcpAll.mcpServers[name];
        }
        if (Object.keys(selected).length > 0) {
          await installMcpForAgent(agent, root, selected, () => 'keep');
          log.success(`  restored missing mcp: ${Object.keys(selected).join(', ')}`);
        }
      }
    }
  }

  for (const extra of extraRoots) {
    const names = await emptyExtraSkillRoot(extra, !!opts.dryRun);
    report.extraRoots[extra] = names;
    if (names.length === 0) continue;
    if (opts.dryRun) log.warn(`would empty extra skill root ${extra}: ${names.join(', ')}`);
    else log.success(`emptied extra skill root ${extra} (${names.length} entries)`);
  }

  const totalRemoved = Object.values(report.agents).reduce((n, a) => n + a.removedSkills.length + a.removedMcp.length, 0)
    + Object.values(report.extraRoots).reduce((n, a) => n + a.length, 0);
  const symlinkFixes = Object.values(report.agents).filter(a => a.brokeSymlink).length;

  if (opts.dryRun) {
    log.info(`dry-run: ${totalRemoved} unmanaged items, symlink-fix=${symlinkFixes}`);
    return report;
  }

  log.info(`reclaim done: removed ${totalRemoved} unmanaged items, symlink-fix=${symlinkFixes}`);
  return report;
}

/** Interactive wrapper: confirm before mutating unless --yes / --dry-run. */
export async function runReclaimCli(opts: ReclaimOptions): Promise<void> {
  if (opts.dryRun || opts.yes) {
    await runReclaim(opts);
    return;
  }
  const preview = await runReclaim({ ...opts, dryRun: true });
  const n = Object.values(preview.agents).reduce((c, a) => c + a.removedSkills.length + a.removedMcp.length, 0)
    + Object.values(preview.extraRoots).reduce((c, a) => c + a.length, 0);
  const links = Object.values(preview.agents).filter(a => a.brokeSymlink).length;
  if (n === 0 && links === 0) {
    log.info('nothing to reclaim');
    return;
  }
  const ok = await confirm({
    message: opts.keepUnmanaged
      ? `Apply reclaim (keep unmanaged skills/mcp)? (${links} skills-dir symlink(s) to break)`
      : `Apply reclaim? (${n} unmanaged deletions, ${links} skills-dir symlink(s) to break)`,
    default: false,
  });
  if (!ok) { log.info('aborted'); return; }
  await runReclaim({ ...opts, yes: true });
}
