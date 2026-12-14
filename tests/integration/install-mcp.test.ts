import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import { installMcpForAgent } from '../../src/installers/mcp';
import { getAgent } from '../../src/agents/registry';

describe('installMcpForAgent', () => {
  it('writes JSON for codebuddy', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const r = await installMcpForAgent(getAgent('codebuddy'), tmp,
      { docsmcp: { url: 'http://x' } }, () => 'replace');
    expect(r.added).toEqual(['docsmcp']);
    const data = await fs.readJson(path.join(tmp, 'mcp.json'));
    expect(data.mcpServers.docsmcp.url).toBe('http://x');
    await fs.remove(tmp);
  });
  it('writes TOML for codex', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const r = await installMcpForAgent(getAgent('codex'), tmp,
      { docsmcp: { url: 'http://x', headers: { A: 'B' } } }, () => 'replace');
    expect(r.added).toEqual(['docsmcp']);
    const txt = await fs.readFile(path.join(tmp, 'config.toml'), 'utf8');
    expect(txt).toContain('[mcp_servers.docsmcp]');
    expect(txt).toContain('[mcp_servers.docsmcp.http_headers]');
    expect(txt).not.toContain('[mcp_servers.docsmcp.headers]');
    expect(txt).toContain('url = "http://x"');
    expect(txt).toContain('A = "B"');
    await fs.remove(tmp);
  });
  it('treats Codex http_headers as equal to JSON headers on reinstall', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const first = await installMcpForAgent(getAgent('codex'), tmp,
      { docsmcp: { url: 'http://x', headers: { A: 'B' } } }, () => 'replace');
    expect(first.added).toEqual(['docsmcp']);
    const second = await installMcpForAgent(getAgent('codex'), tmp,
      { docsmcp: { url: 'http://x', headers: { A: 'B' } } }, () => 'replace');
    expect(second.unchanged).toEqual(['docsmcp']);
    expect(second.replaced).toEqual([]);
    await fs.remove(tmp);
  });
  it('keep policy keeps existing', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    await fs.outputJson(path.join(tmp, 'mcp.json'), { mcpServers: { docsmcp: { url: 'OLD' } } });
    const r = await installMcpForAgent(getAgent('codebuddy'), tmp,
      { docsmcp: { url: 'NEW' } }, () => 'keep');
    expect(r.kept).toEqual(['docsmcp']);
    const data = await fs.readJson(path.join(tmp, 'mcp.json'));
    expect(data.mcpServers.docsmcp.url).toBe('OLD');
    await fs.remove(tmp);
  });
  it('writes JSON mcp.json for pi (pi-mcp-adapter)', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const r = await installMcpForAgent(getAgent('pi'), tmp,
      { docsmcp: { url: 'http://x' } }, () => 'replace');
    expect(r.added).toEqual(['docsmcp']);
    const data = await fs.readJson(path.join(tmp, 'mcp.json'));
    expect(data.mcpServers.docsmcp.url).toBe('http://x');
    await fs.remove(tmp);
  });
  it('writes dsh-mcp-client insert rows into cordis.patch.yml', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const r = await installMcpForAgent(getAgent('dsh'), tmp,
      { docsmcp: { url: 'http://x', headers: { A: 'B' } } }, () => 'replace');
    expect(r.added).toEqual(['docsmcp']);
    const txt = await fs.readFile(path.join(tmp, 'cordis.patch.yml'), 'utf8');
    expect(txt).toContain('@deepseek-ai/dsh-mcp-client');
    expect(txt).toContain('serverName: docsmcp');
    expect(txt).toContain('transport: streamable-http');
    expect(txt).toContain('url: http://x');
    expect(txt).toContain('A: B');
    await fs.remove(tmp);
  });
  it('dsh keep policy leaves existing MCP row and unrelated patches', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-'));
    const file = path.join(tmp, 'cordis.patch.yml');
    await fs.outputFile(file, `- insert:
    - id: user-plugin
      name: '@example/keep-me'
      config:
        foo: 1
- insert:
    - id: mcp-docsmcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: docsmcp
        transport: streamable-http
        url: OLD
`);
    const r = await installMcpForAgent(getAgent('dsh'), tmp,
      { docsmcp: { url: 'NEW' }, extra: { command: 'npx', args: ['-y', 'foo'] } }, () => 'keep');
    expect(r.kept).toEqual(['docsmcp']);
    expect(r.added).toEqual(['extra']);
    const txt = await fs.readFile(file, 'utf8');
    expect(txt).toContain('@example/keep-me');
    expect(txt).toContain('url: OLD');
    expect(txt).toContain('serverName: extra');
    expect(txt).toContain('command: npx');
    await fs.remove(tmp);
  });
});
