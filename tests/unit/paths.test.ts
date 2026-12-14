import { describe, it, expect } from 'vitest';
import { expandHome, installerHome, externalDir, contentRepoDir, lockPath } from '../../src/paths';
import os from 'node:os';
import path from 'node:path';

describe('paths', () => {
  it('expandHome resolves ~', () => {
    expect(expandHome('~/foo')).toBe(path.join(os.homedir(), 'foo'));
    expect(expandHome('/abs')).toBe('/abs');
  });
  it('installerHome is ~/.agent-extension-installer', () => {
    expect(installerHome()).toBe(path.join(os.homedir(), '.agent-extension-installer'));
  });
  it('externalDir is under installerHome', () => {
    expect(externalDir('foo')).toBe(path.join(os.homedir(), '.agent-extension-installer', 'external', 'foo'));
  });
  it('contentRepoDir', () => {
    expect(contentRepoDir()).toBe(path.join(os.homedir(), '.agent-extension-installer', 'agent-extensions'));
  });
  it('lockPath global vs project', () => {
    expect(lockPath('global')).toBe(path.join(os.homedir(), '.agent-extension-installer', 'lock.json'));
    expect(lockPath('project', '/tmp/proj')).toBe('/tmp/proj/.agent-extensions.lock');
  });
});
