import { describe, it, expect } from 'vitest';
import { mergeJsonServers, pruneJsonServers, type ConflictDecision } from '../../src/mcp/merge';

const a = { url: 'http://x' };
const aPrime = { url: 'http://x' };
const b = { url: 'http://y' };

describe('mergeJsonServers', () => {
  it('writes new server', () => {
    const r = mergeJsonServers({ mcpServers: {} }, { docsmcp: a }, () => 'replace');
    expect(r.merged.mcpServers.docsmcp).toEqual(a);
    expect(r.added).toEqual(['docsmcp']);
  });
  it('skips when value identical', () => {
    const r = mergeJsonServers({ mcpServers: { docsmcp: a } }, { docsmcp: aPrime }, () => 'replace');
    expect(r.unchanged).toEqual(['docsmcp']);
    expect(r.replaced).toEqual([]);
  });
  it('keep policy keeps existing different value', () => {
    const r = mergeJsonServers({ mcpServers: { docsmcp: a } }, { docsmcp: b }, () => 'keep');
    expect(r.merged.mcpServers.docsmcp).toEqual(a);
    expect(r.kept).toEqual(['docsmcp']);
  });
  it('replace policy overwrites', () => {
    const r = mergeJsonServers({ mcpServers: { docsmcp: a } }, { docsmcp: b }, () => 'replace');
    expect(r.merged.mcpServers.docsmcp).toEqual(b);
    expect(r.replaced).toEqual(['docsmcp']);
  });
  it('decision callback can vary per server', () => {
    const decisions: Record<string, ConflictDecision> = { s1: 'replace', s2: 'keep' };
    const r = mergeJsonServers(
      { mcpServers: { s1: a, s2: a } },
      { s1: b, s2: b },
      (name) => decisions[name],
    );
    expect(r.merged.mcpServers.s1).toEqual(b);
    expect(r.merged.mcpServers.s2).toEqual(a);
  });
});

describe('pruneJsonServers', () => {
  it('drops servers not in the allowed set', () => {
    const r = pruneJsonServers({ mcpServers: { docsmcp: a, extra: b } }, new Set(['docsmcp']));
    expect(r.pruned.mcpServers).toEqual({ docsmcp: a });
    expect(r.removed).toEqual(['extra']);
  });
  it('keeps everything when all names are allowed', () => {
    const r = pruneJsonServers({ mcpServers: { docsmcp: a } }, new Set(['docsmcp']));
    expect(r.removed).toEqual([]);
    expect(r.pruned.mcpServers.docsmcp).toEqual(a);
  });
});
