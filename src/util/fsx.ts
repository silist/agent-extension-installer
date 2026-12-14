import fs from 'fs-extra';
import path from 'node:path';

export async function copyDir(src: string, dest: string): Promise<void> {
  await fs.remove(dest);
  await fs.copy(src, dest, { dereference: true, errorOnExist: false });
}

export async function symlink(target: string, linkPath: string): Promise<void> {
  await fs.remove(linkPath);
  await fs.ensureDir(path.dirname(linkPath));
  await fs.symlink(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}
