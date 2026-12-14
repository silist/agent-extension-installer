import { describe, it, expect, vi } from 'vitest';
import { jsonServersToToml, tomlServersToJson, CODEX_DROPPED_FIELDS, jsonToDshMcp, dshMcpToJson } from '../../src/mcp/convert';

describe('jsonServersToToml', () => {
  it('converts simple url+headers', () => {
    const json = {
      mcpServers: {
        docsmcp: {
          url: 'https://x',
          headers: { Authorization: 'Bearer abc' },
        },
      },
    };
    const toml = jsonServersToToml(json);
    expect(toml).toContain('[mcp_servers.docsmcp]');
    expect(toml).toContain('url = "https://x"');
    expect(toml).toContain('[mcp_servers.docsmcp.http_headers]');
    expect(toml).not.toContain('[mcp_servers.docsmcp.headers]');
    expect(toml).toContain('Authorization = "Bearer abc"');
  });
  it('converts command+args (stdio)', () => {
    const json = {
      mcpServers: {
        codegraph: { command: 'codegraph', args: ['serve', '--mcp'] },
      },
    };
    const toml = jsonServersToToml(json);
    expect(toml).toContain('[mcp_servers.codegraph]');
    expect(toml).toContain('command = "codegraph"');
    expect(toml).toMatch(/args = \[\s*"serve"\s*,\s*"--mcp"\s*\]/);
  });
  it('drops codex-unsupported fields with warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const json = {
      mcpServers: {
        s: { url: 'http://x', disabled: false, timeout: 60, type: 'http', version: '1.0' },
      },
    };
    const toml = jsonServersToToml(json);
    for (const f of CODEX_DROPPED_FIELDS) {
      expect(toml).not.toMatch(new RegExp(`^${f}\\s*=`, 'm'));
    }
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it('drops args/cwd for http-type servers (streamable_http)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const json = {
      mcpServers: {
        docs_markdown: {
          url: 'https://docs-markdown.mcp.example.com',
          headers: { Authorization: 'Bearer tok' },
          type: 'http',
          args: [],
        },
      },
    };
    const toml = jsonServersToToml(json);
    expect(toml).not.toContain('args');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("dropped stdio-only field 'args'"));
    warn.mockRestore();
  });
  it('keeps args for stdio-type servers (has command)', () => {
    const json = {
      mcpServers: {
        codegraph: { command: 'codegraph', args: ['serve'] },
      },
    };
    const toml = jsonServersToToml(json);
    expect(toml).toContain('args');
  });
  it('round-trip via TOML.parse yields Codex http_headers', async () => {
    const TOML = (await import('@iarna/toml')).default;
    const json = { mcpServers: { s: { url: 'http://x', headers: { A: 'B' } } } };
    const back = TOML.parse(jsonServersToToml(json)) as any;
    expect(back.mcp_servers.s.url).toBe('http://x');
    expect(back.mcp_servers.s.http_headers.A).toBe('B');
    expect(back.mcp_servers.s.headers).toBeUndefined();
  });
});

describe('tomlServersToJson', () => {
  it('maps http_headers back to portable JSON headers', () => {
    expect(tomlServersToJson({
      s: { url: 'http://x', http_headers: { A: 'B' } },
    })).toEqual({ s: { url: 'http://x', headers: { A: 'B' } } });
  });
  it('accepts legacy headers tables written before the remap', () => {
    expect(tomlServersToJson({
      s: { url: 'http://x', headers: { A: 'B' } },
    })).toEqual({ s: { url: 'http://x', headers: { A: 'B' } } });
  });
  it('prefers http_headers when both tables are present', () => {
    expect(tomlServersToJson({
      s: { url: 'http://x', headers: { A: 'old' }, http_headers: { A: 'new' } },
    })).toEqual({ s: { url: 'http://x', headers: { A: 'new' } } });
  });
});

describe('jsonToDshMcp / dshMcpToJson', () => {
  it('converts url+headers to streamable-http', () => {
    const dsh = jsonToDshMcp('docsmcp', { url: 'https://x', headers: { Authorization: 'Bearer abc' } });
    expect(dsh).toEqual({
      transport: 'streamable-http',
      serverName: 'docsmcp',
      url: 'https://x',
      headers: { Authorization: 'Bearer abc' },
    });
  });
  it('converts command+args to stdio', () => {
    const dsh = jsonToDshMcp('codegraph', { command: 'codegraph', args: ['serve', '--mcp'] });
    expect(dsh).toEqual({
      transport: 'stdio',
      serverName: 'codegraph',
      command: 'codegraph',
      args: ['serve', '--mcp'],
    });
  });
  it('drops type/disabled/version and maps timeout', () => {
    const dsh = jsonToDshMcp('s', {
      url: 'http://x', type: 'http', disabled: false, version: '1.0', timeout: 30_000, args: [],
    });
    expect(dsh).toEqual({
      transport: 'streamable-http',
      serverName: 's',
      url: 'http://x',
      toolCallTimeoutMs: 30_000,
    });
    expect(dsh).not.toHaveProperty('args');
    expect(dsh).not.toHaveProperty('type');
  });
  it('round-trips portable fields', () => {
    const json = { command: 'npx', args: ['-y', 'foo'], env: { TOKEN: 'x' } };
    expect(dshMcpToJson(jsonToDshMcp('s', json))).toEqual(json);
  });
  it('rejects CJK/parenthesis serverName (dsh-mcp-client constraint)', () => {
    expect(() => jsonToDshMcp('境外配置系统MCP(测试环境)', { url: 'https://x' })).toThrow(/dsh-mcp-client/);
  });
});
