import path from 'node:path';
import fs from 'fs-extra';
import { copyDir } from '../util/fsx.js';
import { sha256OfDirectory } from '../util/sha.js';
import { contentRepoDir } from '../paths.js';
import type { CommandLayout, InstalledCommandRecord } from '../types.js';

export interface CommandInstallOptions {
  layout?: CommandLayout;
  previousFiles?: string[];
}

export async function installCommandGroup(
  group: string,
  targetCommandsRoot: string,
  opts: CommandInstallOptions = {},
): Promise<InstalledCommandRecord> {
  const src = path.join(contentRepoDir(), 'commands', group);
  const entries = (await fs.readdir(src)).filter(f => f.endsWith('.md')).sort();
  let installedFiles: string[];

  if ((opts.layout ?? 'grouped') === 'flat-prefixed') {
    await fs.ensureDir(targetCommandsRoot);
    if (opts.previousFiles) {
      await Promise.all(opts.previousFiles.map(file => fs.remove(path.join(targetCommandsRoot, file))));
    } else if (await fs.pathExists(targetCommandsRoot)) {
      const current = await fs.readdir(targetCommandsRoot);
      await Promise.all(
        current
          .filter(file => file.startsWith(`${group}-`) && file.endsWith('.md'))
          .map(file => fs.remove(path.join(targetCommandsRoot, file))),
      );
    }
    installedFiles = [];
    for (const file of entries) {
      const destName = `${group}-${file}`;
      await fs.copy(path.join(src, file), path.join(targetCommandsRoot, destName), { overwrite: true });
      installedFiles.push(destName);
    }
  } else {
    const dest = path.join(targetCommandsRoot, group);
    await copyDir(src, dest);
    installedFiles = entries.map(file => path.join(group, file));
  }

  const sha = await sha256OfDirectory(src);
  return { files: entries.length, sha, installedFiles };
}
