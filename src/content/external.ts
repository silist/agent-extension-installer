import YAML from 'yaml';
import fs from 'fs-extra';
import path from 'node:path';
import type { ExternalRepo } from '../types.js';
import { contentRepoDir } from '../paths.js';

export function parseExternalRepos(text: string): ExternalRepo[] {
  const obj = YAML.parse(text) as { repos: ExternalRepo[] };
  return obj.repos;
}

export async function loadExternalRepos(): Promise<ExternalRepo[]> {
  const p = path.join(contentRepoDir(), 'external-skills.yaml');
  return parseExternalRepos(await fs.readFile(p, 'utf8'));
}
