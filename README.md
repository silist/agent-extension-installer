# agent-extension-installer

Install personal agent extensions (skills / commands / mcp / rules) into multiple agent dirs.

## Quick start

```bash
# build & link locally
pnpm install && pnpm build && npm link

# point at your private extensions repo
agent-ext repo set git@github.com:silist/agent-extensions.git

# interactive install
agent-ext add
```

## Commands

| Command | Description |
|---|---|
| `agent-ext add` | Interactive installer (skills/commands/mcp/rules/plugins). Already-installed items are marked `(installed)` and pre-checked. |
| `agent-ext list skills [--external] [--repo NAME]` | List bundled or external skills |
| `agent-ext list commands` | List command groups |
| `agent-ext list mcp` | List MCP servers |
| `agent-ext list installed [--scope global\|project]` | Show what's installed |
| `agent-ext update [--scope ...] [--dry-run] [--yes] [--keep-mcp]` | Pull upstream, re-install changed items, clean up removed ones (skills/commands/rules/plugins/mcp). Installed MCP servers are re-installed from upstream unless `--keep-mcp`. |
| `agent-ext reclaim [--scope ...] [--agents ...] [--dry-run] [--yes] [--keep-unmanaged]` | Fix lock skills (break shared skills-dir symlinks, restore missing). Default also removes unmanaged skills/MCP and empties `~/.agents/skills`. `--keep-unmanaged` keeps those extra skills and MCP servers. |
| `agent-ext sync --from <ID> --to <ID> [--types skill,mcp,rules,plugin] [--scope ...]` | Sync tools from one agent to another |
| `agent-ext remove [--scope ...] [--agents ...] [--yes]` | Interactive uninstaller: pick installed skills/commands/MCP/rules/plugins from the lock |
| `agent-ext remove skill <NAME>` | Uninstall a skill |
| `agent-ext remove command <GROUP>` | Uninstall a command group |
| `agent-ext remove mcp <SERVER>` | Uninstall an MCP server |
| `agent-ext remove rules` | Uninstall rules |
| `agent-ext repo set <URL>` | Set extensions repo URL |
| `agent-ext repo show` | Show current extensions repo URL |
| `agent-ext self-update` | Update agent-ext itself (git pull + build) |

## Supported agents

Full MCP support: antigravity-cli, codebuddy, claude, codex, cursor, gemini-cli, opencode, pi, dsh.
Skills/commands/rules only: amp, antigravity, deepagents, dexto, firebender, github-copilot, kimi-cli, openclaw, warp, zed.

(~/.) is a privatized Claude Code — its config form is identical to `claude` (JSON + `mcpServers`), and like standard Claude Code it supports plugins (`plugins/` dir + `enabledPlugins` in `settings.json`).

`pi` (~/.pi/agent globally, `.pi` in a project) is the Pi coding agent. Skills install to `skills/`. MCP is written to `mcp.json` (`mcpServers`) for [pi-mcp-adapter](https://github.com/nicobailon/pi-mcp-adapter) — Pi itself does not ship MCP.

`dsh` (~/.dsh globally, `.dsh` in a project) is DeepSeek Harness. Skills install to `skills/` (natively scanned). MCP is merged into `cordis.patch.yml` as `@deepseek-ai/dsh-mcp-client` insert rows; the home-level file is auto-loaded for every profile. Unrelated user patches in that file are left in place.

`antigravity-cli` is Google Antigravity CLI (`agy`). Skills, rules, MCP (`mcp_config.json`, `mcpServers`) and plugins are installed into `~/.gemini/config/` globally and `.agents/` in a project. Plugins are auto-discovered from `plugins/`; no `enabledPlugins` setting is needed. Slash commands are generated from skills by agy, so command groups are skipped for this agent. The older `antigravity` target (`~/.antigravity`, skills/commands/rules only) is left untouched.

## Agent & tool selection

On `add`, the agent picker auto-checks agents whose `~/.<agent>` directory already exists on this machine; agents with no existing directory start unchecked. Tool pickers (skills/commands/mcp/rules/plugins) only pre-check items that are already installed — nothing new is checked by default.


## sync

`agent-ext sync --from <A> --to <B>` copies agent A's installed tools directly into agent B (no content repo needed):

- **skills**: copied; external (symlinked) skills are re-linked to the same external target.
- **rules**: copied.
- **mcp**: source servers merged into the target's config (replace on conflict); servers only in the target are left untouched.
- **plugin**: copied + enabled, only if the target supports plugins.

The target's lock entry is updated to match.

## Storage

- Content repo clone: `~/.agent-extension-installer/agent-extensions/`
- External skill repos: `~/.agent-extension-installer/external/<repo>/`
- Lock (global): `~/.agent-extension-installer/lock.json`
- Lock (project): `<project>/.agent-extensions.lock`
- Config: `~/.agent-extension-installer/config.json`

## Conflict policy (MCP)

`add` and `reclaim` default to `keep`: existing user mcp config wins; identical entries are a no-op; new entries are added.

`agent-ext update` defaults to `replace` for servers it already installed, so upstream changes (a changed url, for example) are applied to the local config. Pass `--keep-mcp` to preserve the local config instead. A replacement reuses credentials already present locally, so it never prompts; a server whose new credentials cannot be carried forward from the local config is kept as-is with a warning.

`agent-ext reclaim` makes each agent's `skills/` a real directory (never a symlink to another agent) and restores missing lock skills. By default it also **prunes** MCP servers and skill dirs that are not in the lock, and empties `~/.agents/skills` (Cursor and Pi auto-load that extra root). Pass `--keep-unmanaged` to skip unmanaged skill deletion, extra-root emptying, and MCP prune.
