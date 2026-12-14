import crypto from 'node:crypto';
import fs from 'fs-extra';
import path from 'node:path';

export function sha256OfString(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

export async function sha256OfFile(p: string): Promise<string> {
  const buf = await fs.readFile(p);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function sha256OfDirectory(dir: string): Promise<string> {
  const files: string[] = [];
  async function walk(d: string) {
    const entries = await fs.readdir(d, { withFileTypes: true });
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) files.push(full);
    }
  }
  await walk(dir);
  const hash = crypto.createHash('sha256');
  for (const f of files) {
    const rel = path.relative(dir, f);
    const content = await fs.readFile(f);
    hash.update(rel + '\0');
    hash.update(content);
    hash.update('\0');
  }
  return hash.digest('hex');
}
