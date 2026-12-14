import path from 'node:path';
import fs from 'fs-extra';
import { ensureContentRepo } from '../content/repo.js';
import { loadManifest, listBundledSkills, listPlugins as listManifestPlugins } from '../content/manifest.js';
import { loadExternalRepos } from '../content/external.js';
import { ensureExternalRepo, listSkillsInRepo } from '../content/external-clone.js';
import { contentRepoDir, lockPath } from '../paths.js';
import { readLock } from '../lock.js';
import type { Scope } from '../types.js';

export async function listSkills(opts: { external?: boolean; repo?: string }): Promise<void> {
  await ensureContentRepo();
  const m = await loadManifest();
  if (!opts.external) {
    for (const s of listBundledSkills(m)) console.log(`${s.group}/${s.name}\t${s.path}`);
    return;
  }
  const repos = await loadExternalRepos();
  const filtered = opts.repo ? repos.filter(r => r.name === opts.repo) : repos;
  for (const r of filtered) {
    await ensureExternalRepo(r);
    const skills = await listSkillsInRepo(r);
    for (const s of skills) console.log(`${r.name}\t${s.group ?? '-'}/${s.name}\t${s.subPath}`);
  }
}

export async function listCommands(): Promise<void> {
  await ensureContentRepo();
  const m = await loadManifest();
  for (const g of m.commands.groups) console.log(g);
}

export async function listMcp(): Promise<void> {
  await ensureContentRepo();
  const m = await loadManifest();
  const file = path.join(contentRepoDir(), m.mcp.servers_file);
  const data = await fs.readJson(file);
  for (const n of Object.keys(data.mcpServers).sort()) console.log(n);
}

export async function listPlugins(): Promise<void> {
  await ensureContentRepo();
  const m = await loadManifest();
  for (const p of listManifestPlugins(m)) console.log(`${p.name}\t${p.path}`);
}

export async function listInstalled(scope: Scope, projectRoot?: string): Promise<void> {
  const lock = await readLock(lockPath(scope, projectRoot));
  for (const [aid, entry] of Object.entries(lock.agents)) {
    console.log(`# ${aid} (${entry.scope}) ${entry.root}`);
    for (const name of Object.keys(entry.skills)) console.log(`  skill   ${name}`);
    for (const k of Object.keys(entry.commands)) console.log(`  cmd     ${k}`);
    for (const k of Object.keys(entry.mcp)) console.log(`  mcp     ${k}`);
    for (const k of Object.keys(entry.rules)) console.log(`  rules   ${k}`);
    for (const k of Object.keys(entry.plugins ?? {})) console.log(`  plugin  ${k}`);
  }
}
