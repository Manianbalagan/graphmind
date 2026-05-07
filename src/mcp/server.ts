/**
 * GraphMind MCP Server
 * Exposes graph intelligence as MCP tools for Cursor, Windsurf, Codex, Claude Code, and any
 * other MCP-compatible editor. Run via: graphmind mcp
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import { loadProjectContext } from '../graph/project-context.js';
import { searchFiles, searchSymbols } from '../embeddings/semantic-search.js';
import { getBlastRadius } from '../graph/queries/files.js';
import { getSymbolsForFile, getAllSymbols } from '../graph/queries/symbols.js';
import { getCallChain, getCallers } from '../graph/queries/calls.js';
import { getSchemaStats } from '../graph/schema.js';

// ── Tool definitions ──────────────────────────────────────────────────────────

const TOOLS = [
  {
    name: 'search',
    description: 'Semantic search across files and symbols in the codebase graph.',
    inputSchema: {
      type: 'object',
      properties: {
        query:  { type: 'string', description: 'Search query' },
        limit:  { type: 'number', description: 'Max results (default 8)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'blast_radius',
    description: 'Show all files that transitively depend on a given file (impact analysis).',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Relative file path' },
      },
      required: ['file'],
    },
  },
  {
    name: 'get_symbols',
    description: 'List all symbols (functions, classes, interfaces) in a file.',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Relative file path' },
      },
      required: ['file'],
    },
  },
  {
    name: 'call_chain',
    description: 'Show which files call a given function — the full call chain up to a depth.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol:    { type: 'string', description: 'Function or method name' },
        max_depth: { type: 'number', description: 'Max traversal depth (default 4)' },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'callers',
    description: 'List every file that directly calls a given symbol.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Function or method name' },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'stats',
    description: 'Return graph statistics: node counts, relationship counts.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_functions',
    description: 'List all functions (or a chosen symbol kind) across the entire project.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['function', 'class', 'interface', 'type', 'enum', 'all'],
          description: 'Symbol kind to list (default: function)',
        },
      },
    },
  },
];

// ── Tool handlers ─────────────────────────────────────────────────────────────

async function handleTool(name: string, args: Record<string, unknown>): Promise<string> {
  const { projectId } = loadProjectContext();

  switch (name) {
    case 'search': {
      const query = String(args.query ?? '');
      const limit = Number(args.limit ?? 8);
      const [files, symbols] = await Promise.all([
        searchFiles(query, limit, projectId),
        searchSymbols(query, limit, projectId),
      ]);
      return JSON.stringify({ files, symbols }, null, 2);
    }

    case 'blast_radius': {
      const file = String(args.file ?? '');
      const affected = await getBlastRadius(file, projectId);
      return JSON.stringify({ file, affected_files: affected }, null, 2);
    }

    case 'get_symbols': {
      const file = String(args.file ?? '');
      const symbols = await getSymbolsForFile(file, projectId);
      return JSON.stringify({ file, symbols }, null, 2);
    }

    case 'call_chain': {
      const symbol = String(args.symbol ?? '');
      const maxDepth = Number(args.max_depth ?? 4);
      const chain = await getCallChain(symbol, projectId, maxDepth);
      return JSON.stringify({ symbol, call_chain: chain }, null, 2);
    }

    case 'callers': {
      const symbol = String(args.symbol ?? '');
      const callers = await getCallers(symbol, projectId);
      return JSON.stringify({ symbol, callers }, null, 2);
    }

    case 'stats': {
      const stats = await getSchemaStats();
      return JSON.stringify(stats, null, 2);
    }

    case 'list_functions': {
      const kind = String(args.kind ?? 'function');
      const symbols = await getAllSymbols(projectId, kind === 'all' ? undefined : kind);
      return JSON.stringify({ kind, count: symbols.length, symbols }, null, 2);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// ── Server bootstrap ──────────────────────────────────────────────────────────

export async function startMcpServer(): Promise<void> {
  const { projectName } = loadProjectContext();
  const server = new Server(
    { name: `graphmind:${projectName}`, version: '0.2.0' },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args = {} } = req.params;
    try {
      const result = await handleTool(name, args as Record<string, unknown>);
      return { content: [{ type: 'text', text: result }] };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Error: ${String(err)}` }],
        isError: true,
      };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // MCP communicates over stdio — no console output after connect
}
