import path from 'node:path';
import fs from 'fs-extra';
import { simpleGit } from 'simple-git';
import { execSync } from 'node:child_process';
import { log } from '../util/logger.js';

/** Resolve the project root directory from the running CLI path. */
function resolveProjectRoot(): string | null {
  // process.argv[1] is the executed script, e.g. /path/to/agent-extension-installer/dist/cli.js
  const scriptPath = process.argv[1];
  if (!scriptPath) return null;
  // Walk up from dist/cli.js to find package.json
  let dir = path.dirname(path.dirname(path.resolve(scriptPath)));
  // Also check if this is a symlink via npm link — resolve the real path
  try {
    const realPath = fs.realpathSync(scriptPath);
    dir = path.dirname(path.dirname(path.resolve(realPath)));
  } catch { /* ignore */ }
  if (fs.pathExistsSync(path.join(dir, 'package.json'))) return dir;
  return null;
}

export async function runSelfUpdate(): Promise<void> {
  const projectRoot = resolveProjectRoot();
  if (!projectRoot) {
    log.error('Cannot locate agent-ext installation directory.');
    log.info('If installed via git clone + npm link, run manually:');
    log.info('  cd <repo> && git pull && pnpm build');
    return;
  }

  if (!fs.pathExistsSync(path.join(projectRoot, '.git'))) {
    log.error(`Not a git repository: ${projectRoot}`);
    log.info('self-update only works for git clone + npm link installations.');
    return;
  }

  log.info(`Updating agent-ext at ${projectRoot}...`);

  // git pull
  try {
    const git = simpleGit(projectRoot);
    const result = await git.pull(['--ff-only']);
    if (result.files.length === 0 && result.summary.insertions === 0 && result.summary.deletions === 0) {
      log.success('Already up to date.');
      return;
    }
    log.step(`Pulled ${result.files.length} file(s).`);
  } catch (err: any) {
    log.error(`git pull failed: ${err.message}`);
    log.info('Resolve conflicts manually, then run: pnpm build');
    return;
  }

  // pnpm build
  try {
    execSync('pnpm build', { cwd: projectRoot, stdio: 'inherit', timeout: 60_000 });
    log.success('agent-ext updated successfully.');
  } catch (err: any) {
    log.error(`pnpm build failed: ${err.message}`);
  }
}
