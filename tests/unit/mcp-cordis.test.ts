import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { readCordisMcp, writeCordisMcp } from '../../src/mcp/cordis';

describe('cordis mcp io', () => {
  it('reads missing file as empty', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cordis-'));
    const file = path.join(tmp, 'cordis.patch.yml');
    expect(await readCordisMcp(file)).toEqual({ mcpServers: {} });
    await fs.remove(tmp);
  });
  it('writes stdio and http servers then re-reads portable fields', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cordis-'));
    const file = path.join(tmp, 'cordis.patch.yml');
    await writeCordisMcp(file, {
      mcpServers: {
        docsmcp: { url: 'https://x', headers: { Authorization: 'Bearer abc' } },
        codegraph: { command: 'codegraph', args: ['serve'] },
      },
    });
    const back = await readCordisMcp(file);
    expect(back.mcpServers.docsmcp).toEqual({ url: 'https://x', headers: { Authorization: 'Bearer abc' } });
    expect(back.mcpServers.codegraph).toEqual({ command: 'codegraph', args: ['serve'] });
    await fs.remove(tmp);
  });
  it('preserves unrelated patch rows when updating MCP servers', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cordis-'));
    const file = path.join(tmp, 'cordis.patch.yml');
    await fs.writeFile(file, `- insert:
    - id: user-plugin
      name: '@example/keep-me'
      config:
        foo: 1
`);
    await writeCordisMcp(file, { mcpServers: { s: { url: 'http://y' } } });
    const txt = await fs.readFile(file, 'utf8');
    expect(txt).toContain('@example/keep-me');
    expect(txt).toContain('foo: 1');
    expect(txt).toContain('serverName: s');
    await fs.remove(tmp);
  });
  it('refuses to write an invalid dsh serverName', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cordis-'));
    const file = path.join(tmp, 'cordis.patch.yml');
    await expect(writeCordisMcp(file, {
      mcpServers: { '境外配置系统MCP(测试环境)': { url: 'https://x' } },
    })).rejects.toThrow(/dsh-mcp-client/);
    await fs.remove(tmp);
  });
  it('removes a managed MCP row when it is absent from the write', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cordis-'));
    const file = path.join(tmp, 'cordis.patch.yml');
    await writeCordisMcp(file, { mcpServers: { a: { url: 'http://a' }, b: { url: 'http://b' } } });
    await writeCordisMcp(file, { mcpServers: { b: { url: 'http://b' } } });
    const back = await readCordisMcp(file);
    expect(Object.keys(back.mcpServers).sort()).toEqual(['b']);
    await fs.remove(tmp);
  });
});
