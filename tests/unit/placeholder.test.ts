import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  extractPlaceholders,
  replacePlaceholders,
  hasPlaceholders,
  resolvePlaceholders,
} from '../../src/mcp/placeholder';
import type { McpServerConfig } from '../../src/types';

vi.mock('@inquirer/prompts', () => ({
  input: vi.fn(),
  select: vi.fn(),
}));
// eslint-disable-next-line import/first
import { input, select } from '@inquirer/prompts';

describe('placeholder extraction', () => {
  it('returns empty for configs with no placeholders', () => {
    const configs: Record<string, McpServerConfig> = {
      serverA: { url: 'http://example.com', headers: { Auth: 'Bearer real-token' } },
    };
    expect(extractPlaceholders(configs)).toEqual([]);
  });

  it('extracts placeholders from header values', () => {
    const configs: Record<string, McpServerConfig> = {
      docsmcp: {
        url: 'https://example.com',
        headers: { Authorization: 'Bearer <YOUR_TOKEN_HERE>' },
      },
    };
    const result = extractPlaceholders(configs);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ placeholder: '<YOUR_TOKEN_HERE>', servers: ['docsmcp'] });
  });

  it('extracts multiple placeholders across servers', () => {
    const configs: Record<string, McpServerConfig> = {
      serverA: {
        headers: {
          username: '<YOUR_USERNAME_HERE>',
          token: '<YOUR_TOKEN_HERE>',
        },
      },
      serverB: {
        headers: {
          Authorization: 'Bearer <YOUR_TOKEN_HERE>',
        },
      },
    };
    const result = extractPlaceholders(configs);
    expect(result).toHaveLength(2);

    const staffPh = result.find(r => r.placeholder === '<YOUR_USERNAME_HERE>');
    expect(staffPh).toBeDefined();
    expect(staffPh!.servers).toEqual(['serverA']);

    const tokenPh = result.find(r => r.placeholder === '<YOUR_TOKEN_HERE>');
    expect(tokenPh).toBeDefined();
    expect(tokenPh!.servers.sort()).toEqual(['serverA', 'serverB']);
  });

  it('detects placeholders in nested objects', () => {
    const configs: Record<string, McpServerConfig> = {
      nested: {
        headers: {
          Authorization: 'Bearer <YOUR_TOKEN_HERE>',
        },
        env: {
          SECRET: '<YOUR_SECRET_HERE>',
        },
      },
    };
    const result = extractPlaceholders(configs);
    expect(result).toHaveLength(2);
  });

  it('detects placeholders in array values', () => {
    const configs: Record<string, McpServerConfig> = {
      withArgs: {
        args: ['--token', '<YOUR_TOKEN_HERE>'],
      },
    };
    const result = extractPlaceholders(configs);
    expect(result).toHaveLength(1);
    expect(result[0].placeholder).toBe('<YOUR_TOKEN_HERE>');
  });
});

describe('placeholder replacement', () => {
  it('returns original configs when no placeholders', () => {
    const configs: Record<string, McpServerConfig> = {
      serverA: { url: 'http://example.com' },
    };
    const result: Record<string, any> = replacePlaceholders(configs, {});
    expect(result).not.toBe(configs); // new object
    expect(result).toEqual(configs);
  });

  it('replaces placeholders in header values', () => {
    const configs: Record<string, McpServerConfig> = {
      docsmcp: {
        url: 'https://example.com',
        headers: { Authorization: 'Bearer <YOUR_TOKEN_HERE>' },
      },
    };
    const result: Record<string, any> = replacePlaceholders(configs, {
      '<YOUR_TOKEN_HERE>': 'my-real-token',
    });
    expect(result.docsmcp.headers.Authorization).toBe('Bearer my-real-token');
  });

  it('replaces multiple placeholders', () => {
    const configs: Record<string, McpServerConfig> = {
      apimcp: {
        headers: {
          xApiUser: '<YOUR_USERNAME_HERE>',
          xApiToken: '<YOUR_TOKEN_HERE>',
        },
      },
    };
    const result: Record<string, any> = replacePlaceholders(configs, {
      '<YOUR_USERNAME_HERE>': 'zhangsan',
      '<YOUR_TOKEN_HERE>': 'abc123',
    });
    expect(result.apimcp.headers.xApiUser).toBe('zhangsan');
    expect(result.apimcp.headers.xApiToken).toBe('abc123');
  });

  it('replaces same placeholder across multiple servers', () => {
    const configs: Record<string, McpServerConfig> = {
      serverA: { headers: { Auth: '<YOUR_TOKEN_HERE>' } },
      serverB: { headers: { Auth: 'Bearer <YOUR_TOKEN_HERE>' } },
    };
    const result: Record<string, any> = replacePlaceholders(configs, {
      '<YOUR_TOKEN_HERE>': 'my-token',
    });
    expect(result.serverA.headers.Auth).toBe('my-token');
    expect(result.serverB.headers.Auth).toBe('Bearer my-token');
  });

  it('replaces in nested objects', () => {
    const configs: Record<string, McpServerConfig> = {
      s: { env: { TOKEN: '<YOUR_TOKEN_HERE>' } },
    };
    const result: Record<string, any> = replacePlaceholders(configs, { '<YOUR_TOKEN_HERE>': 'real' });
    expect(result.s.env.TOKEN).toBe('real');
  });

  it('replaces in array values', () => {
    const configs: Record<string, McpServerConfig> = {
      s: { args: ['--token', '<YOUR_TOKEN_HERE>'] },
    };
    const result: Record<string, any> = replacePlaceholders(configs, { '<YOUR_TOKEN_HERE>': 'abc' });
    expect(result.s.args).toEqual(['--token', 'abc']);
  });
});

describe('hasPlaceholders', () => {
  it('returns false for clean configs', () => {
    expect(hasPlaceholders({ a: { url: 'http://x' } })).toBe(false);
  });

  it('returns true when configs contain placeholders', () => {
    expect(hasPlaceholders({ a: { headers: { X: '<YOUR_TOKEN_HERE>' } } })).toBe(true);
  });
});

describe('resolvePlaceholders', () => {
  beforeEach(() => {
    vi.mocked(input).mockReset();
    vi.mocked(select).mockReset();
  });

  it('carries forward an exact-match value from the existing config', async () => {
    const configs: Record<string, McpServerConfig> = {
      srv: { headers: { Token: '<YOUR_TOKEN_HERE>' } },
    };
    const existingConfig: Record<string, McpServerConfig> = {
      srv: { headers: { Token: 'real-token' } },
    };
    // interactive:false throws if anything stays unresolved — proves carry-forward worked
    const result: Record<string, any> = await resolvePlaceholders(configs, { existingConfig, interactive: false });
    expect(result.srv.headers.Token).toBe('real-token');
    expect(input).not.toHaveBeenCalled();
  });

  it('carries forward a value embedded in a surrounding string', async () => {
    const configs: Record<string, McpServerConfig> = {
      srv: { headers: { Authorization: 'Bearer <YOUR_TOKEN_HERE>' } },
    };
    const existingConfig: Record<string, McpServerConfig> = {
      srv: { headers: { Authorization: 'Bearer real-token' } },
    };
    const result: Record<string, any> = await resolvePlaceholders(configs, { existingConfig, interactive: false });
    expect(result.srv.headers.Authorization).toBe('Bearer real-token');
    expect(input).not.toHaveBeenCalled();
  });

  it('carries forward a placeholder from a different already-installed server', async () => {
    const configs: Record<string, McpServerConfig> = {
      trackermcp: { headers: { Authorization: 'Bearer <YOUR_TOKEN_HERE>' } },
    };
    const existingConfig: Record<string, McpServerConfig> = {
      docsmcp: { headers: { Authorization: 'Bearer already-there' } },
    };
    const result: Record<string, any> = await resolvePlaceholders(configs, { existingConfig, interactive: false });
    expect(result.trackermcp.headers.Authorization).toBe('Bearer already-there');
    expect(input).not.toHaveBeenCalled();
  });

  it('caches a carried-forward value in sharedValues', async () => {
    const sharedValues: Record<string, string> = {};
    const configs: Record<string, McpServerConfig> = {
      srv: { headers: { Authorization: 'Bearer <YOUR_TOKEN_HERE>' } },
    };
    const existingConfig: Record<string, McpServerConfig> = {
      srv: { headers: { Authorization: 'Bearer harvested' } },
    };
    await resolvePlaceholders(configs, { existingConfig, sharedValues, interactive: false });
    expect(sharedValues['<YOUR_TOKEN_HERE>']).toBe('harvested');
  });

  it('prompts for an unresolved placeholder and caches it in sharedValues', async () => {
    vi.mocked(select).mockResolvedValue('enter-all' as any);
    vi.mocked(input).mockResolvedValue('shared-token');

    const sharedValues: Record<string, string> = {};
    const configs: Record<string, McpServerConfig> = {
      srv: { headers: { Authorization: 'Bearer <YOUR_TOKEN_HERE>' } },
    };

    const result: Record<string, any> = await resolvePlaceholders(configs, { sharedValues });
    expect(result.srv.headers.Authorization).toBe('Bearer shared-token');
    expect(sharedValues['<YOUR_TOKEN_HERE>']).toBe('shared-token');
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('reuses a value from sharedValues without prompting again (cross-agent)', async () => {
    const sharedValues: Record<string, string> = { '<YOUR_TOKEN_HERE>': 'first-agent-token' };
    const configs: Record<string, McpServerConfig> = {
      srv: { headers: { Authorization: 'Bearer <YOUR_TOKEN_HERE>' } },
    };
    // interactive:false throws if it tries to prompt — proves the shared value short-circuits
    const result: Record<string, any> = await resolvePlaceholders(configs, { sharedValues, interactive: false });
    expect(result.srv.headers.Authorization).toBe('Bearer first-agent-token');
    expect(select).not.toHaveBeenCalled();
    expect(input).not.toHaveBeenCalled();
  });
});
