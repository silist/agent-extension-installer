import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { getAgent } from '../../src/agents/registry';
import { readMcpConfig } from '../../src/mcp/io';
import { readJsonMcp, writeJsonMcp } from '../../src/mcp/json';
import { writeTomlMcp } from '../../src/mcp/toml';

describe('mcp json io', () => {
  it('reads missing file as empty', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const file = path.join(tmp, 'mcp.json');
    expect(await readJsonMcp(file, 'mcpServers')).toEqual({ mcpServers: {} });
    await fs.remove(tmp);
  });
  it('reads a zero-byte config as empty instead of throwing', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const file = path.join(tmp, 'mcp_config.json');
    await fs.writeFile(file, '');
    expect(await readJsonMcp(file, 'mcpServers')).toEqual({ mcpServers: {} });
    // writing must also survive the pre-existing empty file
    await writeJsonMcp(file, 'mcpServers', { mcpServers: { a: { url: 'x' } } });
    expect(await fs.readJson(file)).toEqual({ mcpServers: { a: { url: 'x' } } });
    await fs.remove(tmp);
  });
  it('writes and re-reads preserving extra root keys', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const file = path.join(tmp, 'mcp.json');
    await fs.writeJson(file, { other: 1, mcpServers: { a: { url: 'x' } } });
    await writeJsonMcp(file, 'mcpServers', { mcpServers: { a: { url: 'y' }, b: { url: 'z' } } });
    const out = await fs.readJson(file);
    expect(out.other).toBe(1);
    expect(out.mcpServers.a.url).toBe('y');
    expect(out.mcpServers.b.url).toBe('z');
    await fs.remove(tmp);
  });
});

describe('mcp toml io', () => {
  it('writes mcp_servers to toml', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const file = path.join(tmp, 'config.toml');
    await writeTomlMcp(file, { mcpServers: { docsmcp: { url: 'http://x', headers: { A: 'B' } } } });
    const txt = await fs.readFile(file, 'utf8');
    expect(txt).toContain('[mcp_servers.docsmcp]');
    expect(txt).toContain('[mcp_servers.docsmcp.http_headers]');
    expect(txt).toContain('url = "http://x"');
    const portable = await readMcpConfig(getAgent('codex'), file);
    expect(portable.mcpServers.docsmcp).toEqual({ url: 'http://x', headers: { A: 'B' } });
    await fs.remove(tmp);
  });
  it('reads legacy Codex headers tables as portable JSON headers', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const file = path.join(tmp, 'config.toml');
    await fs.writeFile(file, `[mcp_servers.docsmcp]
url = "http://x"

  [mcp_servers.docsmcp.headers]
  A = "B"
`);
    const portable = await readMcpConfig(getAgent('codex'), file);
    expect(portable.mcpServers.docsmcp).toEqual({ url: 'http://x', headers: { A: 'B' } });
    await fs.remove(tmp);
  });
  it('preserves non-mcp keys when target file already exists', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const file = path.join(tmp, 'config.toml');
    await fs.writeFile(file, 'model = "gpt-5"\n');
    await writeTomlMcp(file, { mcpServers: { s: { url: 'http://y' } } });
    const txt = await fs.readFile(file, 'utf8');
    expect(txt).toContain('model = "gpt-5"');
    expect(txt).toContain('[mcp_servers.s]');
    await fs.remove(tmp);
  });
});
