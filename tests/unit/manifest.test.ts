import { describe, it, expect } from 'vitest';
import { parseManifest, listBundledSkills } from '../../src/content/manifest';
import { parseExternalRepos } from '../../src/content/external';

const MANIFEST_YAML = `
version: 1
skills:
  bundled:
    workflow:
      code-review: { path: skills/workflow/code-review }
      os-dev-workflow: { path: skills/workflow/os-dev-workflow }
    tools:
      metrics-generator: { path: skills/tools/metrics-generator }
  external_repos_file: external-skills.yaml
commands:
  groups: [obsidian]
mcp:
  servers_file: mcp/servers.json
rules:
  files: [rules/agent-extensions-rules.md]
`;

const EXT_YAML = `
repos:
  - name: anthropics-skills
    url: https://github.com/anthropics/skills.git
    skills_dir: skills/
  - name: ext-skills
    url: https://github.com/example/dev-tools-skills.git
    skills_dir: .
`;

describe('manifest', () => {
  it('parses manifest', () => {
    const m = parseManifest(MANIFEST_YAML);
    expect(m.version).toBe(1);
    expect(m.commands.groups).toEqual(['obsidian']);
  });
  it('listBundledSkills flattens groups', () => {
    const m = parseManifest(MANIFEST_YAML);
    const list = listBundledSkills(m);
    expect(list).toHaveLength(3);
    expect(list).toContainEqual({ group: 'workflow', name: 'code-review', path: 'skills/workflow/code-review' });
    expect(list).toContainEqual({ group: 'tools', name: 'metrics-generator', path: 'skills/tools/metrics-generator' });
  });
});

describe('external-skills', () => {
  it('parses repos', () => {
    const repos = parseExternalRepos(EXT_YAML);
    expect(repos).toHaveLength(2);
    expect(repos[0].name).toBe('anthropics-skills');
    expect(repos[1].skills_dir).toBe('.');
  });
});
