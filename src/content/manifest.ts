import YAML from 'yaml';
import fs from 'fs-extra';
import path from 'node:path';
import type { Manifest, BundledSkillEntry, PluginEntry } from '../types.js';
import { contentRepoDir } from '../paths.js';

export function parseManifest(text: string): Manifest {
  return YAML.parse(text) as Manifest;
}

export async function loadManifest(): Promise<Manifest> {
  const p = path.join(contentRepoDir(), 'manifest.yaml');
  return parseManifest(await fs.readFile(p, 'utf8'));
}

export function listBundledSkills(m: Manifest): BundledSkillEntry[] {
  const out: BundledSkillEntry[] = [];
  for (const [group, items] of Object.entries(m.skills.bundled)) {
    for (const [name, { path: p }] of Object.entries(items)) {
      out.push({ group, name, path: p });
    }
  }
  return out;
}

export function listPlugins(m: Manifest): PluginEntry[] {
  if (!m.plugins) return [];
  return Object.entries(m.plugins).map(([name, { path: p }]) => ({ name, path: p }));
}
