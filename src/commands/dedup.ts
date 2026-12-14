import path from 'node:path';
import fs from 'fs-extra';
import { select, input } from '@inquirer/prompts';
import type { Scope, InstalledSkillRecord, LockFile } from '../types.js';
import { lockPath, externalDir, contentRepoDir } from '../paths.js';
import { readLock, writeLock } from '../lock.js';
import { loadConfig } from '../config.js';
import { findDuplicateGroups } from '../dedup/scan.js';
import { enrichGroup } from '../dedup/enrich.js';
import { reinstallSkill, renameSkill } from '../dedup/resolve.js';
import type { SkillInstallOptions } from '../installers/skill.js';
import type { DuplicateGroup, SkillVariant } from '../dedup/types.js';
import { log } from '../util/logger.js';

export interface DedupOptions {
  scope?: Scope;
  agents?: string[];
  dryRun?: boolean;
  projectRoot?: string;
}

export async function runDedup(opts: DedupOptions = {}): Promise<void> {
  const scope: Scope = opts.scope ?? 'global';
  const projectRoot = opts.projectRoot ?? process.cwd();
  const lp = lockPath(scope, projectRoot);
  const cfg = await loadConfig();
  const lock = await readLock(lp);

  let groups = findDuplicateGroups(lock);

  // 若限定了 agents，过滤 variant
  if (opts.agents) {
    const allowed = new Set(opts.agents);
    groups = groups
      .map(g => ({ ...g, variants: g.variants.filter(v => allowed.has(v.agentId)) }))
      .filter(g => {
        const distinct = new Set(g.variants.map(v => v.sourceKey));
        return distinct.size >= 2;
      });
  }

  if (groups.length === 0) {
    log.success('未发现同名重复 skill');
    return;
  }

  // enrich：读 description + commit time
  const enriched: DuplicateGroup[] = [];
  for (const g of groups) {
    const eg = await enrichGroup(g, {
      headCommit: async (v: SkillVariant) => {
        try {
          const srcDir = v.record.kind === 'external'
            ? path.join(externalDir(v.record.repo!), v.record.subPath ?? '')
            : path.join(contentRepoDir(), v.record.sourcePath ?? '');
          if (!(await fs.pathExists(srcDir))) return { sha: '', time: '' };
          const simpleGit = (await import('simple-git')).default;
          const git = simpleGit(srcDir);
          const gl = await git.log({ maxCount: 1, format: { sha: '%H', time: '%cI' } });
          return {
            sha: gl.latest?.sha?.slice(0, 8) ?? '',
            time: gl.latest?.time ?? '',
          };
        } catch {
          return { sha: '', time: '' };
        }
      },
    });
    enriched.push(eg);
  }

  log.info(`发现 ${enriched.length} 个重复 skill`);

  let success = 0, failed = 0, skipped = 0;
  for (const g of enriched) {
    try {
      const result = await resolveOne(g, opts.dryRun ?? false, lock, { scope, projectRoot, skillsRoot: cfg.skillsRoot });
      if (result === 'converge' || result === 'rename') {
        success++;
        // 即时 writeLock 防中断丢失
        if (!opts.dryRun) await writeLock(lp, lock);
      } else if (result === 'skip') {
        skipped++;
      }
    } catch (e: any) {
      log.error(`处理 ${g.skillName} 失败: ${e.message}`);
      failed++;
    }
  }

  if (!opts.dryRun) await writeLock(lp, lock);
  log.info(`处理 ${enriched.length} 组: 成功 ${success}, 失败 ${failed}, 跳过 ${skipped}`);
  if (failed > 0) process.exitCode = 1;
}

async function resolveOne(
  g: DuplicateGroup,
  dryRun: boolean,
  lock: LockFile,
  installOpts: SkillInstallOptions,
): Promise<'converge' | 'rename' | 'skip'> {
  // 展示
  log.info(`━━━ ${g.skillName} — ${g.variants.length} 个变体 ━━━`);
  g.variants.forEach((v, i) => {
    const desc = (v.description ?? '').slice(0, 80);
    log.info(`  [${i + 1}] ${v.agentId} · ${v.sourceLabel}`);
    log.info(`      commit ${v.commitSha || 'unknown'} · ${v.commitTime || 'unknown'}`);
    if (desc) log.info(`      ${desc}`);
  });

  // 选 canonical（默认最新 commit，即 variants[0]）
  const canonicalIdx = await select({
    message: '选择 canonical 来源（默认最新 commit）',
    choices: g.variants.map((v, i) => ({
      name: `[${i + 1}] ${v.agentId} · ${v.sourceLabel}`,
      value: i,
    })),
  }) as number;
  const canonical = g.variants[canonicalIdx];

  // 选动作
  const action = await select({
    message: '对其他变体如何处理',
    choices: [
      { name: 'Converge — 卸载并从 canonical 重装', value: 'converge' },
      { name: 'Rename — 重命名为 <name>-<repo>', value: 'rename' },
      { name: 'Skip — 跳过本组', value: 'skip' },
    ],
  }) as 'converge' | 'rename' | 'skip';

  if (action === 'skip') {
    log.info(`跳过 ${g.skillName}`);
    return 'skip';
  }

  const divergent = g.variants.filter(v => v.sourceKey !== canonical.sourceKey);

  for (const v of divergent) {
    const root = v.root;
    const skillsRoot = path.join(root, 'skills');

    if (action === 'converge') {
      if (dryRun) {
        log.info(`  [dry-run] 将从 canonical 重装 ${v.agentId}/${g.skillName}`);
        continue;
      }
      const newRec = await reinstallSkill(g.skillName, canonical.record, skillsRoot, installOpts);
      const entry = lock.agents[v.agentId];
      if (entry) entry.skills[g.skillName] = newRec;
      log.success(`  ${v.agentId}/${g.skillName} 已从 canonical 重装`);
    } else if (action === 'rename') {
      // 新名基于 divergent 自己的 repo
      const divergentRepo = v.record.kind === 'bundled'
        ? 'bundled'
        : v.record.repo ?? 'unknown';
      const autoName = `${g.skillName}-${divergentRepo}`;
      let newName = await input({
        message: `${v.agentId} 的 ${g.skillName} 重命名为`,
        default: autoName,
      });
      newName = newName.trim();
      if (!newName || newName === g.skillName) {
        log.warn(`  跳过 ${v.agentId}（名称无效）`);
        continue;
      }
      if (dryRun) {
        log.info(`  [dry-run] 将重命名 ${v.agentId}/${g.skillName} → ${newName}`);
        continue;
      }
      const ok = await renameSkill(root, g.skillName, newName, v.record);
      if (!ok) log.warn(`  SKILL.md 无 name 字段，仅重命名目录`);
      const entry = lock.agents[v.agentId];
      if (entry) {
        delete entry.skills[g.skillName];
        entry.skills[newName] = { ...v.record, renamedFrom: g.skillName };
      }
      log.success(`  ${v.agentId}/${g.skillName} → ${newName}`);
    }
  }

  return action;
}
