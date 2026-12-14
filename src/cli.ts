import { Command } from 'commander';
import { runAdd } from './commands/add.js';
import { listSkills, listCommands, listMcp, listPlugins, listInstalled } from './commands/list.js';
import { runUpdate } from './commands/update.js';
import { runDedup } from './commands/dedup.js';
import { removeSkill, removeCommandGroup, removeMcp, removeRules, removePlugin, runRemove } from './commands/remove.js';
import { runSync } from './commands/sync.js';
import { repoSet, repoShow } from './commands/repo.js';
import { configShow, configSet, configReset } from './commands/config.js';
import { runSelfUpdate } from './commands/self-update.js';
import { runReclaimCli } from './commands/reclaim.js';
import { log } from './util/logger.js';

const CANCELLED_EXIT_CODE = 130;

// @inquirer/prompts rejects with ExitPromptError when the user hits Ctrl+C. Without a
// handler that surfaces as an unhandled rejection with a full stack trace, so swallow it.
function isPromptCancellation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return e.name === 'ExitPromptError' || /force closed the prompt/i.test(e.message ?? '');
}

function exitCancelled(): never {
  console.log(); // the prompt leaves the cursor mid-line
  log.warn('Cancelled.');
  process.exit(CANCELLED_EXIT_CODE);
}

function handleFatal(err: unknown): never {
  if (isPromptCancellation(err)) exitCancelled();
  console.error(err instanceof Error ? (err.stack ?? err.message) : err);
  process.exit(1);
}

// Handle Ctrl+C before inquirer/signal-exit gets a chance to reject the pending prompt
// with ExitPromptError (which surfaces as an unhandled rejection + stack trace).
process.on('SIGINT', exitCancelled);
process.on('unhandledRejection', handleFatal);
process.on('uncaughtException', handleFatal);

const program = new Command();
program.name('agent-ext').description('Install personal agent extensions').version('0.1.0');

program.command('add')
  .description('Interactively install skills/commands/mcp/rules/plugins')
  .option('--scope <s>', 'global | project', 'global')
  .option('--agents <ids>', 'comma-separated agent ids')
  .action(async (opts) => {
    await runAdd({
      scope: opts.scope,
      agents: opts.agents ? String(opts.agents).split(',').map((s: string) => s.trim()).filter(Boolean) : undefined,
    });
  });

const list = program.command('list');
list.command('skills')
  .option('--external', 'list skills from external repos')
  .option('--repo <name>', 'limit to one external repo')
  .action(async (o) => listSkills(o));
list.command('commands').action(() => listCommands());
list.command('mcp').action(() => listMcp());
list.command('plugins').action(() => listPlugins());
list.command('installed')
  .option('--scope <s>', 'global | project', 'global')
  .action(async (o) => listInstalled(o.scope, process.cwd()));

program.command('update')
  .description('Pull content repo and re-install changed items per lock')
  .option('--scope <s>', 'global | project', 'global')
  .option('--dry-run', 'print changes only')
  .option('--yes', 'non-interactive')
  .option('--keep-mcp', 'preserve local config of already-installed MCP servers instead of applying upstream changes')
  .action(async (o) => runUpdate({ scope: o.scope, dryRun: o.dryRun, yes: o.yes, keepMcp: o.keepMcp }));

program.command('dedup')
  .description('Detect and resolve same-name skills installed across agents from different sources')
  .option('--scope <s>', 'global | project', 'global')
  .option('--agents <ids>', 'comma-separated agent ids to limit scan')
  .option('--dry-run', 'scan and show duplicates without making changes')
  .action(async (o) => {
    await runDedup({
      scope: o.scope,
      agents: o.agents ? String(o.agents).split(',').map((s: string) => s.trim()).filter(Boolean) : undefined,
      dryRun: o.dryRun,
    });
  });

program.command('reclaim')
  .description('Fix lock-owned skills/mcp: break shared skills symlinks, restore missing lock skills; default also removes unmanaged skills/MCP (preserves shared ~/.agents/skills store)')
  .option('--scope <s>', 'global | project', 'global')
  .option('--agents <ids>', 'comma-separated agent ids')
  .option('--dry-run', 'print changes only')
  .option('--yes', 'non-interactive')
  .option('--skip-extra-roots', 'do not empty ~/.agents/skills')
  .option('--keep-unmanaged', 'do not delete skills/MCP outside the lock; still fix skills-dir symlinks and restore missing lock items')
  .action(async (o) => {
    await runReclaimCli({
      scope: o.scope,
      agents: o.agents ? String(o.agents).split(',').map((s: string) => s.trim()).filter(Boolean) : undefined,
      dryRun: o.dryRun,
      yes: o.yes,
      skipExtraRoots: o.skipExtraRoots,
      keepUnmanaged: o.keepUnmanaged,
    });
  });

program.command('sync')
  .description('Sync tools (skill/mcp/rules/plugin) from one agent to another')
  .option('--from <id>', 'source agent id')
  .option('--to <id>', 'target agent id')
  .option('--scope <s>', 'global | project', 'global')
  .option('--types <list>', 'comma-separated: skill,mcp,rules,plugin')
  .option('--yes', 'non-interactive (requires --from and --to)')
  .action(async (o) => {
    await runSync({
      from: o.from,
      to: o.to,
      scope: o.scope,
      types: o.types ? String(o.types).split(',').map((s: string) => s.trim()).filter(Boolean) as any : undefined,
      yes: o.yes,
    });
  });

const parseAgents = (v?: string) => v ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined;

const remove = program.command('remove')
  .description('Interactively remove installed skills/commands/mcp/rules/plugins (or use a subcommand)')
  .option('--scope <s>', 'global | project', 'global')
  .option('--agents <ids>', 'comma-separated agent ids')
  .option('--yes', 'skip confirmation')
  .action(async (o: any) => {
    await runRemove({ scope: o.scope, agents: parseAgents(o.agents), yes: o.yes });
  });

const optsRemove = (cmd: any) => cmd
  .option('--scope <s>', 'global | project', 'global')
  .option('--agents <ids>', 'comma-separated agent ids');

optsRemove(remove.command('skill <name>')).action((name: string, o: any) =>
  removeSkill(name, { scope: o.scope, agents: parseAgents(o.agents) }));
optsRemove(remove.command('command <group>')).action((group: string, o: any) =>
  removeCommandGroup(group, { scope: o.scope, agents: parseAgents(o.agents) }));
optsRemove(remove.command('mcp <server>')).action((server: string, o: any) =>
  removeMcp(server, { scope: o.scope, agents: parseAgents(o.agents) }));
optsRemove(remove.command('rules')).action((o: any) =>
  removeRules({ scope: o.scope, agents: parseAgents(o.agents) }));
optsRemove(remove.command('plugin <name>')).action((name: string, o: any) =>
  removePlugin(name, { scope: o.scope, agents: parseAgents(o.agents) }));

const repo = program.command('repo');
repo.command('set <url>').action((url: string) => repoSet(url));
repo.command('show').action(() => repoShow());

const config = program.command('config')
  .description('View or update installer settings (e.g. shared skills-root)');
config.command('show').action(() => configShow());
config.command('set <key> <value>')
  .description('Set a config value (keys: skills-root, repo)')
  .action((key: string, value: string) => configSet(key, value));
config.command('reset <key>')
  .description('Reset a config value to default (keys: skills-root)')
  .action((key: string) => configReset(key));

program.command('self-update')
  .description('Update agent-ext itself (git pull + build)')
  .action(() => runSelfUpdate());

program.parseAsync(process.argv).catch(handleFatal);
