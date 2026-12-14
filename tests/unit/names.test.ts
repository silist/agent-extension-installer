import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';
import os from 'node:os';
import {
  isValidSkillName,
  isValidMcpServerName,
  assertSkillName,
  assertMcpServerName,
  assertSkillMdName,
} from '../../src/util/names';

describe('skill names', () => {
  it('accepts Agent Skills names', () => {
    expect(isValidSkillName('metrics-generator')).toBe(true);
    expect(isValidSkillName('code-review')).toBe(true);
    expect(isValidSkillName('a')).toBe(true);
  });
  it('rejects CJK, underscores, and empty', () => {
    expect(isValidSkillName('idkey-埋点生成器')).toBe(false);
    expect(isValidSkillName('idkey_generator')).toBe(false);
    expect(isValidSkillName('')).toBe(false);
    expect(isValidSkillName('-leading')).toBe(false);
    expect(() => assertSkillName('idkey-埋点生成器')).toThrow(/Agent Skills/);
  });
  it('requires SKILL.md name to match directory', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sk-'));
    const p = path.join(dir, 'SKILL.md');
    await fs.writeFile(p, '---\nname: idkey-埋点生成器\n---\n');
    await expect(assertSkillMdName(p, 'metrics-generator')).rejects.toThrow(/Invalid skill name/);
    await fs.writeFile(p, '---\nname: other\n---\n');
    await expect(assertSkillMdName(p, 'metrics-generator')).rejects.toThrow(/must match directory/);
    await fs.writeFile(p, '---\nname: metrics-generator\n---\n');
    await expect(assertSkillMdName(p, 'metrics-generator')).resolves.toBeUndefined();
    await fs.remove(dir);
  });
});

describe('mcp server names', () => {
  it('accepts dsh-mcp-client names', () => {
    expect(isValidMcpServerName('oversea-configsvr-test')).toBe(true);
    expect(isValidMcpServerName('oversea-configsvr-prod')).toBe(true);
    expect(isValidMcpServerName('service-beta-rpc-call')).toBe(true);
    expect(isValidMcpServerName('A_b-1')).toBe(true);
  });
  it('rejects CJK, parentheses, and names over 32 chars', () => {
    expect(isValidMcpServerName('境外配置系统MCP(测试环境)')).toBe(false);
    expect(isValidMcpServerName('oversea config')).toBe(false);
    expect(isValidMcpServerName('x'.repeat(33))).toBe(false);
    expect(() => assertMcpServerName('境外配置系统MCP(测试环境)')).toThrow(/dsh-mcp-client/);
  });
});
