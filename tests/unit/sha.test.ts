import { describe, it, expect } from 'vitest';
import { sha256OfString, sha256OfDirectory } from '../../src/util/sha';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';

describe('sha', () => {
  it('sha256OfString deterministic', () => {
    expect(sha256OfString('abc')).toBe(sha256OfString('abc'));
    expect(sha256OfString('abc')).not.toBe(sha256OfString('abd'));
    expect(sha256OfString('abc')).toHaveLength(64);
  });
  it('sha256OfDirectory stable across calls', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sha-'));
    await fs.writeFile(path.join(tmp, 'a.txt'), 'A');
    await fs.writeFile(path.join(tmp, 'b.txt'), 'B');
    const h1 = await sha256OfDirectory(tmp);
    const h2 = await sha256OfDirectory(tmp);
    expect(h1).toBe(h2);
    await fs.writeFile(path.join(tmp, 'a.txt'), 'AA');
    const h3 = await sha256OfDirectory(tmp);
    expect(h3).not.toBe(h1);
    await fs.remove(tmp);
  });
});
