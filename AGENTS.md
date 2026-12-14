# AGENTS.md — agent-extension-installer

CLI tool to install/update/remove personal agent extensions (skills, commands, MCP servers, rules) across multiple coding agents.

## Quick Start

```bash
# Node >= 18, uses pnpm
pnpm install && pnpm build && npm link   # makes `agent-ext` available globally
agent-ext add                             # interactive install
agent-ext update                          # pull latest and re-install changed items
```

## Commands

| Command | Description |
|---|---|
| `agent-ext add` | Interactive install of skills/commands/mcp/rules. Already-installed items show `(installed)` and are pre-checked. |
| `agent-ext list skills [--external] [--repo <name>]` | List available skills |
| `agent-ext list commands` | List available command groups |
| `agent-ext list mcp` | List available MCP servers |
| `agent-ext list plugins` | List available plugins |
| `agent-ext list installed [--scope global\|project]` | Show installed items from lock |
| `agent-ext update [--dry-run] [--yes] [--keep-mcp]` | Pull content repo, re-install changed items. Already-installed MCP servers are re-installed from upstream unless `--keep-mcp`. |
| `agent-ext reclaim [--scope global\|project] [--agents <ids>] [--dry-run] [--yes] [--keep-unmanaged]` | Exclusive ownership of **lock** items: break shared skills-dir symlinks, restore missing lock skills/MCP. Default also deletes skills/MCP not in the lock and empties `~/.agents/skills`. `--keep-unmanaged` skips those deletions. Preview with `--dry-run`. |
| `agent-ext dedup [--scope global\|project] [--agents <ids>] [--dry-run]` | Detect and resolve same-name skills across agents from different sources. Per-duplicate: converge (reinstall from canonical source) or rename (with SKILL.md name update). |
| `agent-ext sync --from <id> --to <id> [--types skill,mcp,rules,plugin] [--scope ...]` | Sync one agent's tools to another (file copy, no content repo) |
| `agent-ext remove skill <name>` | Uninstall a skill |
| `agent-ext remove command <group>` | Uninstall a command group |
| `agent-ext remove mcp <server>` | Uninstall an MCP server |
| `agent-ext remove rules` | Uninstall rules files |
| `agent-ext remove plugin <name>` | Uninstall a plugin (removes tree + disables in settings.json) |
| `agent-ext repo set <url>` | Set content repo URL |
| `agent-ext repo show` | Show current content repo URL |
| `agent-ext self-update` | Update agent-ext itself (git pull + build) |

Common options: `--scope global|project` (default: global), `--agents <ids>` (comma-separated).

## Architecture

### Source Layout

```
src/
  cli.ts                    — Commander entry point
  types.ts                  — Core domain types (AgentId, Manifest, LockFile, etc.)
  config.ts                 — Installer config (content repo URL)
  paths.ts                  — Path helpers (~ expansion, dirs, lock path)
  lock.ts                   — Lock file read/write (tracks SHA per installed item)
  git.ts                    — cloneOrUpdate with 30s timeout + cleanup

  agents/
    registry.ts             — 22 AgentDescriptor entries, resolveRoot

  content/
    manifest.ts             — Parse manifest.yaml, list bundled skills
    external.ts             — Parse external-skills.yaml
    repo.ts                 — ensureContentRepo (clone/update)
    external-clone.ts       — ensureExternalRepo (with graceful failure), listSkillsInRepo


  installers/
    skill.ts                — installBundledSkill / installExternalSkill (canonical .agents/skills store + per-agent symlink), ensureOwnedSkillsRoot
    command.ts              — installCommandGroup (copyDir)
    rules.ts                — installRulesFile (copy single file)
    plugin.ts               — installPlugin (copy tree + enable in settings.json), setPluginEnabled
    mcp.ts                  — installMcpForAgent (merge into agent config)

  reclaim/
    scan.ts                 — unmanaged skill names, extra skill roots (~/.agents/skills)
    materialize.ts          — break skills-dir symlink + reinstall lock skills

  mcp/
    json.ts                 — Read/write JSON MCP config
    toml.ts                 — Read/write TOML MCP config (codex)
    cordis.ts               — Read/write DeepSeek Harness cordis.patch.yml MCP inserts
    io.ts                   — Format-dispatching MCP read/write
    convert.ts              — JSON→TOML / JSON→DSH conversion, dropped fields
    merge.ts                — Merge MCP servers with conflict policy
    placeholder.ts          — Scan for <YOUR_*_HERE> tokens, interactive resolution, carry-forward from existing config

  commands/
    add.ts                  — Full interactive orchestrator (reads lock for installed state)
    list.ts                 — List available/installed items
    update.ts               — SHA-diff update detection
    reclaim.ts              — Exclusive skills/mcp ownership vs lock
    sync.ts                 — Copy one agent's installed tools into another (no content repo)
    remove.ts               — Uninstall per type
    repo.ts                 — Repo URL management
    self-update.ts          — git pull + build for git clone + npm link installs

  interactive/
    prompts.ts              — @inquirer/prompts wrappers (show (installed) labels)
    browse.ts               — Browse external repos and pick skills

  util/
    sha.ts                  — SHA-256 of string/file/directory
    fsx.ts                  — copyDir, symlink helpers
    logger.ts               — kleur-based colored logging
```

### Key Concepts

- **Agents**: 19 supported. 9 with MCP support (antigravity-cli, codebuddy, claude, codex, cursor, gemini-cli, opencode, pi, dsh). 10 skills-only (amp, antigravity, deepagents, dexto, firebender, github-copilot, kimi-cli, openclaw, warp, zed).
- **pi** (~/.pi/agent globally, `.pi` in a project): installer writes skills to `<root>/skills/` (`~/.pi/agent/skills/`) and MCP to `mcp.json` (`mcpServers`, consumed by [pi-mcp-adapter](https://github.com/nicobailon/pi-mcp-adapter) — Pi itself does not ship MCP). Pi *also* auto-loads `~/.agents/skills/` and project `.agents/skills/`. Same-name skills in both places produce Pi `[Skill conflicts]`: it keeps `~/.pi/agent/skills/` and skips `~/.agents/skills/`. That is a warning, not an install failure. Pi does not read `commands/` (it uses skills and prompt templates).
- **dsh** (~/.dsh globally, `.dsh` in a project): skills go to `<root>/skills/` (natively scanned). MCP is written as `@deepseek-ai/dsh-mcp-client` insert rows in `cordis.patch.yml` (the home-level file is auto-loaded for every profile). Unrelated user patches in that file are left in place. DSH does not consume Claude-style slash `commands/`.
- **antigravity-cli** (`agy`, Google Antigravity CLI): config root is `~/.gemini/config` globally and `.agents` in a project, so `skills/`, `rules/`, `mcp_config.json` (`mcpServers`) and `plugins/` land in the CLI's official locations. Plugins in `plugins/` are auto-discovered (no `enabledPlugins` setting); command groups are skipped because agy converts skills into slash commands. The pre-existing `antigravity` target (`~/.antigravity`, skills/commands/rules only) is unchanged.
- **Plugins**: Only agents with `supportsPlugins` (currently `antigravity-cli`, `claude`, and `codebuddy`) receive plugins. A plugin is a whole directory tree (with `plugin.json`) copied to `<root>/plugins/<name>/`. For Claude-style agents it is enabled via `enabledPlugins["<name>@local"] = true` in the agent's `settings.json`; Antigravity CLI auto-discovers plugins from `plugins/`, so it has no `settingsPath`. Other agents skip plugin selections with a warning.
- **Commands**: Agents with `supportsCommands === false` skip command groups (Antigravity CLI turns each skill into a slash command automatically).
- **Scope**: `global` (installs to `~/.<agent>/`) or `project` (installs to `<cwd>/.<agent>/`).
- **Bundled skills**: Copied from content repo to target. **External skills**: Symlinked from cloned external repos.
- **MCP formats**: JSON for most agents, TOML for codex/Cordis YAML for dsh. Codex drops `disabled`, `timeout`, `type`, `version` fields, and maps JSON `headers` → TOML `http_headers` (Codex ignores `headers`, which yields HTTP 401 `missing_bearer_token`). Read path maps `http_headers` back to `headers` so merge/placeholders/sync stay on the portable JSON shape. DSH maps JSON `{url,headers}` → `transport: streamable-http` and `{command,args,env}` → `transport: stdio`, writing one plugin insert per server. MCP `serverName` keys must match `^[A-Za-z0-9_-]{1,32}$` (`@deepseek-ai/dsh-mcp-client`); skill `name` must match `^[a-z0-9]+(-[a-z0-9]+)*$` and the directory name. Installer rejects invalid names instead of writing configs that fail to load.
- **MCP merge conflict policy**: `keep` (existing wins), `replace`, `skip`. `reclaim` then **prunes** servers that are not in the lock.
- **Exclusive skills/mcp (`reclaim`)**: opt-in. Always: break a `skills/` symlink onto another agent and reinstall **lock** skills into a real directory; restore missing lock skills/MCP. Default (destructive): **delete** skill dirs and MCP servers not in the lock, and unless `--skip-extra-roots` **empty all of `~/.agents/skills`**. `--keep-unmanaged` skips unmanaged skill deletion, extra-root emptying, **and** MCP prune. Always `--dry-run` first. Do **not** use default reclaim just to silence Pi `[Skill conflicts]`.
- **MCP placeholders**: Content repo uses `<YOUR_TOKEN_HERE>` / `<YOUR_USERNAME_HERE>` for auth values. On `add` and `update`, real values are carried forward from already-installed agent MCP configs (same server, or another server with a matching path; including embeddings like `Bearer <YOUR_TOKEN_HERE>`). Credentials are entered at most once per run (values shared across all agents). If every selected agent already has every picked server, `add` skips the prompt (`keep` would discard new values). On `update`, an already-installed server is re-installed from upstream, so upstream changes win over local edits; `--keep-mcp` preserves the local config instead. When the new config needs a credential that cannot be carried forward from the local config, that server is kept as-is with a warning rather than prompting. Pattern: `/<YOUR_[A-Z_]+_HERE>/`.
- **Lock file**: Tracks SHA per installed item. Global: `~/.agent-extension-installer/lock.json`. Project: `<project>/.agent-extensions.lock`.
- **Timeouts**: Git clone/fetch wrapped with 30s timeout. Failed external repos are skipped gracefully.

### Content Repo (agent-extensions)

The installer reads from a content repo (default: `git@github.com:silist/agent-extensions.git`), cloned to `~/.agent-extension-installer/agent-extensions/`. Structure:

```
manifest.yaml               — Content index
external-skills.yaml        — External repo definitions
skills/<group>/<name>/      — Bundled skills
commands/<group>/*.md       — Slash commands
plugins/<name>/             — Full CodeBuddy plugins (plugin.json + hooks/commands/mcp)
mcp/servers.json            — MCP server configs
rules/                      — Rules files
```

### Data Flow (add)

1. `ensureContentRepo()` — clone or update content repo
2. `loadManifest()` — parse manifest.yaml
3. `loadExternalRepos()` — parse external-skills.yaml
4. Read lock file early to determine installed state (skills/commands/mcp/rules/plugins); already-installed items show `(installed)` and are pre-checked. **Non-installed items are never default-checked.** The agent picker auto-checks agents whose `~/.<agent>` dir already exists on this machine.
5. Interactive prompts for agent/scope/selections
6. Apply per agent: skills (bundled/external) → commands → rules → MCP (with placeholder resolution)
7. Write lock file with SHA records (SHAs use content repo version, not resolved-placeholder version)


### Data Flow (sync)

`sync` copies an agent's *already-installed* tools directly into another agent — it does not touch the content repo. One source, one target per invocation (e.g. `--from codebuddy --to pi`, then again `--to dsh`). `--types` is `skill,mcp,rules,plugin` — **not commands**.

1. Resolve source/target agents + scope; refuse if same agent.
2. For each selected type, read the source agent's files and write them into the target root:
   - skills → copy (bundled) or re-link (external, same `linkTarget`) into `<toRoot>/skills/`
   - rules → copy each file
   - plugin → copy tree + enable in settings.json (only if target `supportsPlugins`; pi/dsh skip)
   - mcp → read source servers, `installMcpForAgent` with `replace` policy (target-only servers left untouched)
3. Update the target's lock entry (reusing the source SHA for MCP so `update` won't churn).

Migrating an existing agent onto pi/dsh:

```bash
agent-ext self-update   # other machines: git pull + build so TUI lists pi/dsh
agent-ext sync --from codebuddy --to pi  --types skill,mcp --scope global --yes
agent-ext sync --from codebuddy --to dsh --types skill,mcp --scope global --yes
```

Pi `[Skill conflicts]` after sync are expected if `~/.agents/skills` already has the same names. Pi keeps `~/.pi/agent/skills/` and skips the shared copies — safe to ignore. Do **not** run `reclaim` to "fix" this; reclaim would also delete every skill/MCP not recorded in the lock.

### Data Flow (reclaim)

Opt-in exclusive ownership. Preview with `--dry-run`. Without `--yes`, the CLI confirms after a dry-run (default: no).

1. For each lock agent: if `skills/` is a symlink onto another tree, break it and reinstall **lock** skills into a real directory; restore missing lock skills.
2. Unless `--keep-unmanaged`: **delete** every skill directory under that agent's `skills/` whose name is not in the lock (dotfiles / skip-list excepted).
3. Unless `--keep-unmanaged`: **prune** MCP servers in the agent config that are not in the lock. Missing lock MCP servers are still restored.
4. Unless `--skip-extra-roots` or `--keep-unmanaged`: **empty** `~/.agents/skills` (write a README + `.managed-by-agent-ext`). This is the whole extra root, not a per-name collide filter.

### Data Flow (update)

1. Pull latest content repo
2. Compare lock SHA vs current SHA for each installed item
3. Re-install changed items only. Installed MCP servers are included: they are rewritten from upstream (unless `--keep-mcp`), reusing placeholder values already present in the local config.

## Testing

```bash
pnpm test                                    # all tests (unit + integration + e2e)
pnpm test tests/unit/placeholder.test.ts     # single test file
pnpm test -t "extracts placeholders"         # filter by test name
pnpm test -- --reporter=verbose              # verbose output
pnpm test:watch                              # watch mode
pnpm typecheck                               # TypeScript check only (tsc --noEmit)
```

- **Unit**: `tests/unit/` — pure logic (sha, registry, manifest, MCP convert/merge, lock)
- **Integration**: `tests/integration/` — file I/O (content repo, skill/command/rules install, MCP install, external clone)
- **E2E**: `tests/e2e/full-flow.test.ts` — add→update→remove for codebuddy+codex

Integration/e2e tests use `core.excludesFile=/dev/null` to override global gitignore when creating test repos.

## Build

```bash
pnpm build    # tsup → dist/cli.js (ESM)
```

## Common Pitfalls

- **Stale global CLI**: `agent-ext` is `npm link` → `dist/cli.js`. Source changes (new agents like `pi`/`dsh`) do not appear in the TUI until `pnpm build` or `agent-ext self-update`. `agent-ext sync help` is not Commander help — it enters the TUI; use `agent-ext sync --help`.
- **Pi `[Skill conflicts]`**: Pi scans `~/.pi/agent/skills/` (installer target) **and** `~/.agents/skills/`. Syncing skills into Pi while the shared root still has the same names makes Pi keep the former and skip the latter. This is a warning, not a failure — ignore it, or delete only the duplicate names from one of the two dirs. **Do not `reclaim` for this.** Reclaim would wipe unmanaged skills/MCP on every lock agent and empty all of `~/.agents/skills`.
- **Skill `name` frontmatter**: Pi/DSH require `name` = kebab-case (`^[a-z0-9]+(-[a-z0-9]+)*$`) matching the directory. Names with underscores (e.g. `idkey-generator` if the YAML `name` is not kebab) produce a Pi validation warning; the installer rejects invalid names rather than writing unloadable configs.
- **Global gitignore**: If `core.excludesFile` ignores `**/*.md`, SKILL.md files won't be committed to the content repo → ENOENT at runtime. Fix: adjust global gitignore or `git add -f`.
- **simple-git clone base**: Must use `simpleGit(path.dirname(dest)).clone(url, path.basename(dest))` — cloning from a CWD with its own `.git` causes issues.
- **External repo unreachable**: Returns `failed: true` with 30s timeout. `browseAndSelectExternal` returns `null`, which must be filtered out by callers.
- **Rules path doubling**: `manifest.rules.files` contains full relative paths (e.g. `rules/agent-extensions-rules.md`). Installer must NOT prepend `rules/` again — just `path.join(contentRepoDir(), fileName)`.
