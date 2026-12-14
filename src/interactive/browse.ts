import { checkbox, Separator } from '@inquirer/prompts';
import ora from 'ora';
import path from 'node:path';
import type { ExternalRepo } from '../types.js';
import { ensureExternalRepo, listSkillsInRepo, type ExternalSkillCandidate } from '../content/external-clone.js';
import { externalDir } from '../paths.js';
import { readSkillDescription } from '../util/frontmatter.js';
import { log } from '../util/logger.js';

export interface ExternalSelection {
  repo: ExternalRepo;
  commit: string;
  picks: ExternalSkillCandidate[];
}

export interface ExternalSkillChoiceData {
  choices: any[];
  selectableCount: number;
}

function isNoSelectableChoicesError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('No selectable choices');
}

export async function buildExternalSkillChoices(
  repo: ExternalRepo,
  candidates: ExternalSkillCandidate[],
): Promise<ExternalSkillChoiceData> {
  const choices: any[] = [];
  let selectableCount = 0;
  let lastGroup = '__none__';

  for (const c of candidates) {
    if (!c.name || typeof c.subPath !== 'string') continue;

    const g = c.group ?? '(root)';
    if (g !== lastGroup) { choices.push(new Separator(`── ${g} ──`)); lastGroup = g; }
    const description = await readSkillDescription(path.join(externalDir(repo.name), c.subPath, 'SKILL.md'));
    choices.push({ name: c.name, value: c.subPath, description });
    selectableCount += 1;
  }

  return { choices, selectableCount };
}

export async function browseAndSelectExternal(repo: ExternalRepo): Promise<ExternalSelection | null> {
  const spinner = ora(`Cloning ${repo.name}...`).start();
  const result = await ensureExternalRepo(repo);
  if (result.failed) {
    spinner.fail(`${repo.name}: clone failed — ${result.error}`);
    return null;
  }
  const candidates = await listSkillsInRepo(repo);
  if (candidates.length === 0) {
    spinner.warn(`${repo.name}: no skills found`);
    return null;
  }
  spinner.succeed(`${repo.name}: ${candidates.length} skills found`);

  const { choices, selectableCount } = await buildExternalSkillChoices(repo, candidates);
  if (selectableCount === 0) {
    log.warn(`${repo.name}: no selectable skills found — skipping`);
    return null;
  }

  let pickedSubPaths: string[];
  try {
    pickedSubPaths = await checkbox({ message: `Pick skills from ${repo.name}`, choices, pageSize: 30 });
  } catch (error) {
    if (!isNoSelectableChoicesError(error)) throw error;
    log.warn(`${repo.name}: no selectable skills found — skipping`);
    return null;
  }
  const picks = candidates.filter(c => pickedSubPaths.includes(c.subPath));
  return { repo, commit: result.commit, picks };
}
