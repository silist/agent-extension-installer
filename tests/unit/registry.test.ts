import { describe, it, expect } from 'vitest';
import { getAgent, listAgents, listMcpAgents, listPluginAgents, resolveRoot } from '../../src/agents/registry';
import os from 'node:os';
import path from 'node:path';

describe('agent registry', () => {
  it('getAgent codebuddy descriptor', () => {
    const a = getAgent('codebuddy');
    expect(a.id).toBe('codebuddy');
    expect(a.mcpFormat).toBe('json');
    expect(a.mcpConfigPath).toBe('mcp.json');
  });
  it('codex uses TOML', () => {
    expect(getAgent('codex').mcpFormat).toBe('toml');
  });
  it('listPluginAgents returns only plugin-supporting agents', () => {
    const ids = listPluginAgents().map(a => a.id).sort();
    expect(ids).toEqual(['antigravity-cli', 'claude', 'codebuddy'].sort());
  });
  it('listAgents includes all 19', () => {
    expect(listAgents().length).toBeGreaterThanOrEqual(19);
  });
  it('pi installs skills under ~/.pi/agent and MCP as mcp.json', () => {
    const a = getAgent('pi');
    expect(a.globalRoot).toBe('~/.pi/agent');
    expect(a.projectRoot).toBe('.pi');
    expect(a.mcpFormat).toBe('json');
    expect(a.mcpConfigPath).toBe('mcp.json');
    expect(a.mcpRootKey).toBe('mcpServers');
    expect(resolveRoot(a, 'global')).toBe(path.join(os.homedir(), '.pi/agent'));
    expect(resolveRoot(a, 'project', '/tmp/proj')).toBe('/tmp/proj/.pi');
  });
  it('dsh installs skills under ~/.dsh and MCP as cordis.patch.yml', () => {
    const a = getAgent('dsh');
    expect(a.globalRoot).toBe('~/.dsh');
    expect(a.projectRoot).toBe('.dsh');
    expect(a.mcpFormat).toBe('cordis');
    expect(a.mcpConfigPath).toBe('cordis.patch.yml');
    expect(resolveRoot(a, 'global')).toBe(path.join(os.homedir(), '.dsh'));
    expect(resolveRoot(a, 'project', '/tmp/proj')).toBe('/tmp/proj/.dsh');
  });
  it('antigravity-cli uses the official agy config roots', () => {
    const a = getAgent('antigravity-cli');
    expect(a.mcpConfigPath).toBe('mcp_config.json');
    expect(a.mcpFormat).toBe('json');
    expect(a.mcpRootKey).toBe('mcpServers');
    expect(a.supportsPlugins).toBe(true);
    expect(a.pluginsDir).toBe('plugins');
    expect(a.supportsCommands).toBe(false);
    expect(a.settingsPath).toBeUndefined();
    const global = resolveRoot(a, 'global');
    const project = resolveRoot(a, 'project', '/tmp/proj');
    expect(path.join(global, 'skills')).toBe(path.join(os.homedir(), '.gemini/config/skills'));
    expect(path.join(global, 'rules')).toBe(path.join(os.homedir(), '.gemini/config/rules'));
    expect(path.join(global, 'mcp_config.json')).toBe(path.join(os.homedir(), '.gemini/config/mcp_config.json'));
    expect(path.join(global, 'plugins')).toBe(path.join(os.homedir(), '.gemini/config/plugins'));
    expect(path.join(project, 'skills')).toBe('/tmp/proj/.agents/skills');
    expect(path.join(project, 'mcp_config.json')).toBe('/tmp/proj/.agents/mcp_config.json');
  });
  it('listMcpAgents returns only mcp-supporting', () => {
    const ids = listMcpAgents().map(a => a.id).sort();
    expect(ids).toEqual([
      'claude', 'codebuddy',
      'codex', 'cursor', 'dsh', 'gemini-cli', 'opencode', 'pi',
      'antigravity-cli',
    ].sort());
  });
  it('resolveRoot global vs project', () => {
    expect(resolveRoot(getAgent('codebuddy'), 'global')).toBe(path.join(os.homedir(), '.codebuddy'));
    expect(resolveRoot(getAgent('codebuddy'), 'project', '/tmp/proj')).toBe('/tmp/proj/.codebuddy');
  });
});
