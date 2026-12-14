import { describe, it, expect } from 'vitest';
import { getAgent } from '../../src/agents/registry';
import { agentChoices, pickCommandGroups, pickMcpServers, pickRules, pickPlugins } from '../../src/interactive/prompts';

describe('interactive prompts', () => {
  it('preselects only detected agents', () => {
    const choices = agentChoices(
      [getAgent('codebuddy'), getAgent('codex'), getAgent('cursor')],
      new Set(['codebuddy', 'cursor']),
    );

    expect(choices).toEqual([
      { name: 'codebuddy', value: 'codebuddy', checked: true },
      { name: 'codex', value: 'codex', checked: false },
      { name: 'cursor', value: 'cursor', checked: true },
    ]);
  });

  it('returns empty selections when no checkbox choices exist', async () => {
    await expect(pickCommandGroups([])).resolves.toEqual([]);
    await expect(pickMcpServers([])).resolves.toEqual([]);
    await expect(pickRules([])).resolves.toEqual([]);
    await expect(pickPlugins([])).resolves.toEqual([]);
  });
});
