import { checkbox, select, confirm, Separator } from '@inquirer/prompts';
import path from 'node:path';
import type { AgentDescriptor, AgentId, BundledSkillEntry, ExternalRepo, PluginEntry } from '../types.js';

export interface StaleSkill {
  agentId: string;
  name: string;
  kind: 'bundled' | 'external';
  repo?: string;
  installedPath: string;
  commit?: string;
}

import { listAgents, listInstalledAgents } from '../agents/registry.js';
import { contentRepoDir } from '../paths.js';
import { readSkillDescription } from '../util/frontmatter.js';
import type { ExternalSelection } from './browse.js';

function isNoSelectableChoicesError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('No selectable choices');
}

export async function checkboxOrEmpty<T>(
  config: Parameters<typeof checkbox>[0],
  selectableCount: number,
): Promise<T[]> {
  if (selectableCount === 0) return [];
  try {
    return await checkbox(config) as T[];
  } catch (error) {
    if (!isNoSelectableChoicesError(error)) throw error;
    return [];
  }
}

export function agentChoices(
  agents: AgentDescriptor[],
  installedIds: Set<AgentId>,
): { name: string; value: AgentId; checked: boolean }[] {
  return agents.map(a => ({
    name: a.id,
    value: a.id,
    checked: installedIds.has(a.id),
  }));
}

export async function pickAgents(): Promise<AgentDescriptor[]> {
  const all = listAgents();
  const installedIds = new Set((await listInstalledAgents()).map(a => a.id));
  const ids = await checkbox({
    message: 'Select target agents (checked = existing ~/.<agent> dir detected)',
    choices: agentChoices(all, installedIds),
    required: true,
    pageSize: 30,
  });
  return all.filter(a => ids.includes(a.id));
}

export async function pickScope(): Promise<'global' | 'project'> {
  return select({
    message: 'Install scope',
    choices: [
      { name: 'global (~/.<agent>/)', value: 'global' as const },
      { name: 'project (./.<agent>/)', value: 'project' as const },
    ],
  });
}

export async function pickBundledSkills(
  skills: BundledSkillEntry[],
  installedNames?: Set<string>,
): Promise<BundledSkillEntry[]> {
  const choices: any[] = [];
  let selectableCount = 0;
  let lastGroup = '';
  for (const s of skills) {
    if (!s.name || !s.group) continue;
    if (s.group !== lastGroup) { choices.push(new Separator(`── ${s.group} ──`)); lastGroup = s.group; }
    const installed = installedNames?.has(s.name);
    const description = await readSkillDescription(path.join(contentRepoDir(), s.path, 'SKILL.md'));
    choices.push({
      name: installed ? `${s.name} (installed)` : s.name,
      value: `${s.group}/${s.name}`,
      checked: installed,
      description,
    });
    selectableCount += 1;
  }
  const picked = await checkboxOrEmpty<string>({ message: 'Pick bundled skills', choices, pageSize: 30 }, selectableCount);
  return skills.filter(s => picked.includes(`${s.group}/${s.name}`));
}

export async function pickCommandGroups(groups: string[], installedNames?: Set<string>): Promise<string[]> {
  const validGroups = groups.filter(Boolean);
  return checkboxOrEmpty<string>({
    message: 'Pick command groups',
    choices: validGroups.map(g => {
      const installed = installedNames?.has(g);
      return { name: installed ? `${g} (installed)` : g, value: g, checked: installed };
    }),
    pageSize: 30,
  }, validGroups.length);
}

export async function pickMcpServers(names: string[], installedNames?: Set<string>): Promise<string[]> {
  const validNames = names.filter(Boolean);
  return checkboxOrEmpty<string>({
    message: 'Pick MCP servers',
    choices: validNames.map(n => {
      const installed = installedNames?.has(n);
      return { name: installed ? `${n} (installed)` : n, value: n, checked: installed };
    }),
    pageSize: 30,
  }, validNames.length);
}

export async function pickRules(files: string[], installedNames?: Set<string>): Promise<string[]> {
  const validFiles = files.filter(Boolean);
  return checkboxOrEmpty<string>({
    message: 'Install rules?',
    choices: validFiles.map(f => {
      const installed = installedNames?.has(f);
      return { name: installed ? `${f} (installed)` : f, value: f, checked: installed };
    }),
    pageSize: 30,
  }, validFiles.length);
}

export async function pickPlugins(plugins: PluginEntry[], installedNames?: Set<string>): Promise<string[]> {
  const validPlugins = plugins.filter(p => p.name);
  return checkboxOrEmpty<string>({
    message: 'Pick plugins (installed into the agent plugin dir + enabled in settings.json)',
    choices: validPlugins.map(p => {
      const installed = installedNames?.has(p.name);
      return { name: installed ? `${p.name} (installed)` : p.name, value: p.name, checked: installed };
    }),
    pageSize: 30,
  }, validPlugins.length);
}

export async function confirmExternalRepos(repos: ExternalRepo[]): Promise<ExternalRepo[]> {
  const validRepos = repos.filter(r => r.name);
  const picked = await checkboxOrEmpty<string>({
    message: 'Browse external skill repos? (each one will be cloned)',
    choices: validRepos.map(r => ({ name: r.name, value: r.name })),
    pageSize: 30,
  }, validRepos.length);
  return repos.filter(r => picked.includes(r.name));
}

export interface ReviewData {
  agents: AgentDescriptor[];
  scope: 'global' | 'project';
  bundledSkills: BundledSkillEntry[];
  externalSelections: ExternalSelection[];
  commandGroups: string[];
  mcpServers: string[];
  rulesFiles: string[];
  plugins?: string[];
}

export async function confirmReview(d: ReviewData): Promise<boolean> {
  const lines: string[] = [
    '',
    '─── Review Installation ───────────────',
    `  Agents:    ${d.agents.map(a => a.id).join(', ')}`,
    `  Scope:     ${d.scope}`,
  ];
  if (d.bundledSkills.length > 0) {
    lines.push(`  Skills:    ${d.bundledSkills.map(s => s.name).join(', ')}`);
  }
  for (const sel of d.externalSelections) {
    if (sel.picks.length > 0) {
      lines.push(`  External:  ${sel.picks.map(p => `${p.name} (${sel.repo.name})`).join(', ')}`);
    }
  }
  if (d.commandGroups.length > 0) {
    lines.push(`  Commands:  ${d.commandGroups.join(', ')}`);
  }
  if (d.mcpServers.length > 0) {
    lines.push(`  MCP:       ${d.mcpServers.join(', ')}`);
  }
  if (d.rulesFiles.length > 0) {
    lines.push(`  Rules:     ${d.rulesFiles.join(', ')}`);
  }
  if (d.plugins && d.plugins.length > 0) {
    lines.push(`  Plugins:   ${d.plugins.join(', ')}`);
  }
  const totalItems = d.bundledSkills.length
    + d.externalSelections.reduce((n, s) => n + s.picks.length, 0)
    + d.commandGroups.length
    + d.mcpServers.length
    + d.rulesFiles.length
    + (d.plugins?.length ?? 0);
  if (totalItems === 0) {
    lines.push('  (nothing selected)');
  }
  lines.push('──────────────────────────────────────');
  console.log(lines.join('\n'));
  return confirm({ message: 'Proceed with installation?', default: true });
}

export interface RemovableItem {
  kind: 'skill' | 'command' | 'mcp' | 'rules' | 'plugin';
  name: string;
  agents: string[];
  description?: string;
}

const REMOVABLE_KIND_LABELS: Record<RemovableItem['kind'], string> = {
  skill: 'Skills',
  command: 'Commands',
  mcp: 'MCP Servers',
  rules: 'Rules',
  plugin: 'Plugins',
};

function removableItemKey(item: RemovableItem): string {
  return `${item.kind}:${item.name}`;
}

export async function pickInstalledAgents(ids: string[]): Promise<string[]> {
  return checkbox({
    message: 'Select agents to remove from',
    choices: ids.map(id => ({ name: id, value: id, checked: true })),
    required: true,
    pageSize: 30,
  });
}

export async function pickInstalledItems(
  items: RemovableItem[],
  showAgents: boolean,
): Promise<RemovableItem[]> {
  const choices: any[] = [];
  let lastKind: RemovableItem['kind'] | '' = '';
  for (const it of items) {
    if (it.kind !== lastKind) {
      choices.push(new Separator(`── ${REMOVABLE_KIND_LABELS[it.kind]} ──`));
      lastKind = it.kind;
    }
    choices.push({
      name: showAgents ? `${it.name}  (${it.agents.join(', ')})` : it.name,
      value: removableItemKey(it),
      description: it.description,
    });
  }
  const picked = await checkboxOrEmpty<string>({ message: 'Pick installed items to remove', choices, pageSize: 30 }, items.length);
  const keys = new Set(picked);
  return items.filter(i => keys.has(removableItemKey(i)));
}

export async function confirmRemove(items: RemovableItem[], agents: string[]): Promise<boolean> {
  console.log('\n─── Review Removal ────────────────────');
  console.log(`  Agents: ${agents.join(', ')}`);
  for (const it of items) console.log(`  - [${it.kind}] ${it.name}`);
  console.log('──────────────────────────────────────');
  return confirm({ message: 'Remove these items?', default: false });
}

export async function pickStaleSkillsToClean(stale: StaleSkill[]): Promise<StaleSkill[]> {
  const chosen = await checkboxOrEmpty<string>({
    message: `Found ${stale.length} stale skill(s) no longer upstream. Pick which to clean up:`,
    choices: stale.map(s => {
      const label = `[${s.agentId}] ${s.name}${s.repo ? ` (${s.repo})` : ' (bundled)'}`;
      return { name: label, value: label, checked: true };
    }),
    pageSize: 30,
  }, stale.length);
  return stale.filter(s => {
    const label = `[${s.agentId}] ${s.name}${s.repo ? ` (${s.repo})` : ' (bundled)'}`;
    return chosen.includes(label);
  });
}
