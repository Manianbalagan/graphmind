#!/usr/bin/env node
import { Command } from 'commander';
import { closeDriver } from '../src/graph/client.js';

const program = new Command();

program
  .name('graphmind')
  .description('Graph-DB middleware for Claude Code — persistent memory, semantic search, 25-language parsing, session replay')
  .version('0.2.0');

program
  .command('init')
  .description('Initialize GraphMind in the current project')
  .option('--skip-index', 'Skip initial file indexing')
  .option('--embeddings', 'Pre-generate semantic embeddings (slower init)')
  .option('--name <name>', 'Human-readable project name (default: folder name)')
  .action(async (opts) => {
    const { runInit } = await import('../src/cli/init.js');
    await runInit({ skipIndex: opts.skipIndex, embeddings: opts.embeddings, name: opts.name });
  });

program
  .command('index [path]')
  .description('Index (or re-index) the project files using tree-sitter (25+ languages)')
  .option('--embeddings', 'Also generate semantic embeddings')
  .action(async (path, opts) => {
    const { runIndex } = await import('../src/cli/index-cmd.js');
    await runIndex(path, { embeddings: opts.embeddings });
  });

program
  .command('status')
  .description('Show graph stats, token totals, and open bugs')
  .action(async () => {
    const { runStatus } = await import('../src/cli/status.js');
    await runStatus();
  });

program
  .command('search <query>')
  .description('Semantic search across files and symbols')
  .option('-n, --limit <n>', 'Max results', '8')
  .action(async (query, opts) => {
    const { runSearch } = await import('../src/cli/search.js');
    await runSearch(query, { limit: parseInt(opts.limit) });
  });

program
  .command('blast-radius <file>')
  .description('Show all files that transitively depend on the given file')
  .action(async (file) => {
    const { runBlastRadius } = await import('../src/cli/search.js');
    await runBlastRadius(file);
  });

program
  .command('replay [session-id]')
  .description('List recent sessions or replay a specific session by ID prefix')
  .action(async (sessionId) => {
    const { runReplay } = await import('../src/cli/replay.js');
    await runReplay(sessionId);
  });

program
  .command('watch [path]')
  .description('Watch for file changes and auto-re-index in real time')
  .action(async (path) => {
    const { runWatch } = await import('../src/cli/watch.js');
    await runWatch(path);
  });

program
  .command('hook <action>')
  .description('Manage git hooks: install | uninstall')
  .action(async (action) => {
    const { runHookInstall, runHookUninstall } = await import('../src/cli/hook-cmd.js');
    if (action === 'install') await runHookInstall();
    else if (action === 'uninstall') await runHookUninstall();
    else { console.error('Unknown action. Use: install | uninstall'); process.exit(1); }
  });

program
  .command('report')
  .description('Generate graphmind-out/GRAPH_REPORT.md — god nodes, communities, surprising connections')
  .action(async () => {
    const { runReport } = await import('../src/cli/report.js');
    await runReport();
  });

program
  .command('wiki')
  .description('Generate graphmind-out/wiki/ — one Markdown page per detected community')
  .action(async () => {
    const { runWiki } = await import('../src/cli/wiki.js');
    await runWiki();
  });

program
  .command('ui')
  .description('Start the web dashboard')
  .option('-p, --port <port>', 'Port to listen on', '7890')
  .action(async (opts) => {
    const { runUI } = await import('../src/cli/ui.js');
    runUI(parseInt(opts.port));
  });

program
  .command('clean')
  .description('Remove orphan nodes for deleted files')
  .action(async () => {
    const { runClean } = await import('../src/cli/clean.js');
    await runClean();
  });

program
  .command('mcp')
  .description('Start the GraphMind MCP server (stdio transport) — connects Cursor, Windsurf, Codex, Claude Code')
  .action(async () => {
    const { startMcpServer } = await import('../src/mcp/server.js');
    await startMcpServer();
  });

program
  .command('call-chain <symbol>')
  .description('Show which files call a given function and their depth in the call graph')
  .option('-d, --depth <n>', 'Max traversal depth', '4')
  .action(async (symbol, opts) => {
    const { loadProjectContext } = await import('../src/graph/project-context.js');
    const { getCallChain, getCallers } = await import('../src/graph/queries/calls.js');
    const { projectId } = loadProjectContext();
    const [chain, callers] = await Promise.all([
      getCallChain(symbol, projectId, parseInt(opts.depth)),
      getCallers(symbol, projectId),
    ]);
    if (!callers.length) { console.log(`No callers found for "${symbol}".`); return; }
    console.log(`\nDirect callers of "${symbol}":`);
    callers.forEach((f) => console.log(`  ${f}`));
    if (chain.length) {
      console.log(`\nFull call chain (depth ≤ ${opts.depth}):`);
      chain.forEach((c) => console.log(`  ${'  '.repeat(c.depth - 1)}→ ${c.file} (depth ${c.depth})`));
    }
  });

program
  .command('arch')
  .description('Generate graphmind-out/ARCHITECTURE.md — full repo structure, communities, entry points, data flow')
  .option('-o, --output <path>', 'Output file path')
  .action(async (opts) => {
    const { runArch } = await import('../src/cli/arch-cmd.js');
    await runArch({ output: opts.output });
  });

program
  .command('docs [file]')
  .description('Generate function documentation from the graph (writes graphmind-out/FUNCTION_DOCS.md)')
  .option('--kind <kind>', 'Symbol kind to document: function | class | interface | type | enum | all', 'function')
  .option('-o, --output <path>', 'Output file path (default: graphmind-out/FUNCTION_DOCS.md)')
  .action(async (file, opts) => {
    const { runDocs } = await import('../src/cli/docs-cmd.js');
    await runDocs(file, { kind: opts.kind, output: opts.output });
  });

program
  .command('export')
  .description('Export the project graph as JSON or CSV')
  .option('--format <format>', 'json or csv', 'json')
  .option('-o, --output <path>', 'Output file path')
  .action(async (opts) => {
    const { runExport } = await import('../src/cli/export.js');
    await runExport(opts.format, opts.output);
  });

program.parseAsync(process.argv).finally(() => closeDriver());
