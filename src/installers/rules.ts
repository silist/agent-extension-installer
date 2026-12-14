import path from 'node:path';
import fs from 'fs-extra';
import { sha256OfFile } from '../util/sha.js';
import { contentRepoDir } from '../paths.js';
import type { InstalledRulesRecord } from '../types.js';

export async function installRulesFile(
  fileName: string,
  targetRulesRoot: string,
): Promise<InstalledRulesRecord> {
  const src = path.join(contentRepoDir(), fileName);
  const dest = path.join(targetRulesRoot, path.basename(fileName));
  await fs.ensureDir(targetRulesRoot);
  await fs.copy(src, dest, { overwrite: true });
  const sha = await sha256OfFile(src);
  return { sha };
}
