# GraphMind

> **Graph-DB middleware for Claude Code** — persistent memory, semantic search, call-chain analysis, MCP server, AI chat, and a live visual dashboard.

GraphMind sits between you and Claude Code and acts as a second brain backed by **Neo4j**. Every file read, write, and bash command is logged to a graph database. On every subsequent action, GraphMind injects relevant context — file summaries, related files, known bugs, and convention violations — directly into Claude's context window, eliminating redundant reads and lost session state.

```
You  ──▶  Claude Code  ──▶  [PreToolUse hook]  ──▶  GraphMind  ──▶  Neo4j
                        ◀──  context injected  ◀──

Cursor / Windsurf ──▶  [MCP stdio transport]  ──▶  GraphMind  ──▶  Neo4j
```

### Why graph instead of flat files?

| | Flat files | GraphMind |
|---|---|---|
| Storage | Markdown + JSON | Neo4j graph DB |
| Relationships | None | File→Symbol, Bug→File, Session→Action, File→File (CALLS) |
| Search | Keyword | Semantic (local embeddings, no API key) |
| Multi-project | One folder = one project | Unlimited projects, one DB |
| Dependency tracking | ✗ | Blast-radius via `IMPORTS` edges |
| Call graph | ✗ | `CALLS` edges with transitive traversal |
| Visualisation | ✗ | Interactive Cytoscape.js dashboard |
| AI chat | ✗ | Graph-grounded streaming chat (Claude) |
| MCP | ✗ | Full MCP server (Cursor, Windsurf, Codex, Claude Code) |
| Docs generation | ✗ | Architecture, Wiki, Report, Function docs |

---

## Table of Contents

1. [Prerequisites](#1-prerequisites)
2. [Install Neo4j](#2-install-neo4j)
3. [Clone & Build GraphMind](#3-clone--build-graphmind)
4. [Configure Credentials](#4-configure-credentials)
5. [Initialize in Your Project](#5-initialize-in-your-project)
6. [Verify It Works](#6-verify-it-works)
7. [CLI Reference](#7-cli-reference)
8. [Web Dashboard](#8-web-dashboard)
9. [MCP Server](#9-mcp-server)
10. [Documentation Generation](#10-documentation-generation)
11. [Call Chain Tracking](#11-call-chain-tracking)
12. [Project Import](#12-project-import)
13. [Multi-Project & Multi-User Setup](#13-multi-project--multi-user-setup)
14. [How the Hooks Work](#14-how-the-hooks-work)
15. [Uninstalling / Removing Hooks](#15-uninstalling--removing-hooks)
16. [Troubleshooting](#16-troubleshooting)
17. [Project Structure](#17-project-structure)

---

## 1. Prerequisites

| Requirement | Version | Check |
|---|---|---|
| Node.js | ≥ 20.0.0 | `node --version` |
| npm | ≥ 9 | `npm --version` |
| Claude Code CLI | latest | `claude --version` |
| Neo4j | 5.x Community+ | see [§ 2](#2-install-neo4j) |
| Git | any | `git --version` |

> **Embeddings note:** The local `all-MiniLM-L6-v2` model (~25 MB) downloads automatically on first use from Hugging Face. No API key required for search. An **Anthropic API key** is needed only for the AI Chat panel and documentation generation commands.

---

## 2. Install Neo4j

Pick **one** of the three options below.

### Option A — Docker (recommended)

```bash
docker run \
  --name graphmind-neo4j \
  -p 7474:7474 -p 7687:7687 \
  -e NEO4J_AUTH=neo4j/changeme \
  --restart unless-stopped \
  -d neo4j:5
```

Wait ~10 seconds, then open **http://localhost:7474**. Log in with `neo4j / changeme`.

### Option B — Neo4j Desktop

1. Download from **https://neo4j.com/download/**
2. Install, launch, create a **Local DBMS** → set password → click **Start**
3. Default bolt URI: `bolt://localhost:7687`

### Option C — Neo4j AuraDB (free cloud tier)

1. Sign up at **https://console.neo4j.io/**
2. Create a free **AuraDB Free** instance
3. Download the generated `.env` credentials — copy the URI, username, and password

> **Community Edition note:** GraphMind is fully compatible with Neo4j Community Edition. It avoids Enterprise-only features (`NODE KEY`, `ON CREATE SET` guard syntax) and uses MERGE + `coalesce()` patterns instead.

---

## 3. Clone & Build GraphMind

```bash
git clone https://github.com/your-org/graphmind.git
cd graphmind

# Install dependencies (~170 MB, includes ONNX runtime for local embeddings)
npm install

# Compile TypeScript → dist/
npm run build
```

### Register the `graphmind` command globally

```bash
npm link
```

Verify:

```bash
graphmind --version
# 0.2.0
```

---

## 4. Configure Credentials

```bash
cp .env.example .env
```

Edit `.env`:

```dotenv
# Neo4j connection
NEO4J_URI=bolt://localhost:7687
NEO4J_USER=neo4j
NEO4J_PASSWORD=changeme

# Anthropic — required for AI Chat and docs generation
ANTHROPIC_API_KEY=sk-ant-...

# Optional
GRAPHMIND_PORT=7890        # web dashboard port (default 7890)
GRAPHMIND_USER=alice       # override auto-detected OS username
```

> **AuraDB tip:** The URI looks like `neo4j+s://xxxxxxxx.databases.neo4j.io`. Paste it exactly.

---

## 5. Initialize in Your Project

```bash
cd /path/to/your/project
graphmind init
```

Optional flags:

```bash
graphmind init --name "My Project"   # set a human-readable project name
graphmind init --skip-index          # skip file indexing (useful in CI)
graphmind init --embeddings          # pre-generate semantic embeddings
```

`init` does all of the following in one shot:

1. ✅ Verifies Neo4j connectivity
2. ✅ Creates graph schema (indexes + constraints)
3. ✅ Generates a stable **project ID** (SHA-1 of project path) + detects user ID
4. ✅ Creates a **Project node** in Neo4j storing the human-readable name
5. ✅ Seeds default coding conventions
6. ✅ Walks and indexes all supported files (25+ languages via tree-sitter)
7. ✅ Extracts symbols (functions, classes, interfaces, types, enums…)
8. ✅ Builds `IMPORTS` dependency edges and `CALLS` call-graph edges
9. ✅ Patches `.claude/settings.json` with `PreToolUse` / `PostToolUse` hooks

```
GraphMind init

Connecting to Neo4j… OK
Creating schema… OK
Project    : My Project
Project ID : a3f2b1c9d4e5f6a7
User ID    : alice

Seeding conventions… OK
Wrote .graphmind/config.json
Registered hooks in .claude/settings.json

Indexing /path/to/your/project…
  342 files indexed
  Symbols + call graph done.
Done.

✓ GraphMind initialized. Run `graphmind ui` to open the dashboard.
```

---

## 6. Verify It Works

```bash
graphmind status
```

```
Neo4j connection: OK

● My Project  (current)
  Project ID : a3f2b1c9d4e5f6a7
  User ID    : alice

Graph nodes:
  File              342
  Symbol           1 847
  Convention          4
  Session             0
  Bug                 0
  Project             1

Relationships:
  DEFINES          1 847
  IMPORTS            412
  CALLS              693
```

### Open the dashboard

```bash
graphmind ui
# GraphMind UI running at http://localhost:7890
```

---

## 7. CLI Reference

```
graphmind <command> [options]
```

### Indexing & setup

| Command | Description |
|---|---|
| `graphmind init` | Initialize GraphMind in the current project |
| `graphmind init --name <name>` | Set a human-readable project name |
| `graphmind init --skip-index` | Init without file indexing |
| `graphmind init --embeddings` | Init and pre-generate semantic embeddings |
| `graphmind index [path]` | Re-index the project (or a subdirectory) |
| `graphmind index --embeddings` | Re-index and regenerate embeddings |
| `graphmind clean` | Remove orphan nodes for deleted files |
| `graphmind watch [path]` | Watch for file changes and auto-re-index |
| `graphmind hook install` | Install git pre-commit hook |
| `graphmind hook uninstall` | Remove git pre-commit hook |

### Search & analysis

| Command | Description |
|---|---|
| `graphmind status` | Show graph stats, token totals, open bugs |
| `graphmind search <query>` | Semantic search across files and symbols |
| `graphmind search <query> -n 15` | Return up to 15 results |
| `graphmind blast-radius <file>` | List all files that transitively depend on a file |
| `graphmind call-chain <symbol>` | Show which files call a function and call depth |
| `graphmind call-chain <symbol> -d 6` | Traverse up to depth 6 |

### Documentation generation

| Command | Description |
|---|---|
| `graphmind arch` | Generate `graphmind-out/ARCHITECTURE.md` |
| `graphmind arch -o custom/path.md` | Output to a custom path |
| `graphmind report` | Generate `graphmind-out/GRAPH_REPORT.md` (god nodes, communities) |
| `graphmind wiki` | Generate `graphmind-out/wiki/` — one page per community |
| `graphmind docs` | Generate `graphmind-out/FUNCTION_DOCS.md` for all functions |
| `graphmind docs [file]` | Generate docs for a single file |
| `graphmind docs --kind class` | Filter by kind: `function\|class\|interface\|type\|enum\|all` |
| `graphmind docs -o custom.md` | Output to a custom path |

### Session replay

| Command | Description |
|---|---|
| `graphmind replay` | List last 10 sessions with token totals |
| `graphmind replay <id-prefix>` | Replay a specific session's action timeline |

### Web & MCP

| Command | Description |
|---|---|
| `graphmind ui` | Start the web dashboard on port 7890 |
| `graphmind ui --port 3000` | Start on a custom port |
| `graphmind mcp` | Start the MCP server (stdio transport) |

### Export

| Command | Description |
|---|---|
| `graphmind export` | Export graph as JSON |
| `graphmind export --format csv` | Export as CSV |
| `graphmind export -o snapshot.json` | Export to a specific path |

---

## 8. Web Dashboard

```bash
graphmind ui
# open http://localhost:7890
```

The dashboard has six panels:

### Graph

- **Interactive graph** powered by Cytoscape.js
- Nodes sized by **connection degree** — hub files appear larger
- **Neighbourhood highlight** — click any node to dim everything except its direct connections
- **Hover tooltips** — see label, name, token count, and description without clicking
- **Inline search** — type in the toolbar to highlight and pan to matching nodes
- **Label filter chips** — toggle File, Symbol, Bug, Session, Convention, Project visibility
- **Layout cycling** — switch between cose, breadthfirst, circle, grid, and concentric layouts
- **Blast radius** — click a File node, then ⚡ Blast Radius to highlight all dependants

### Search

- **Semantic search** with local embeddings (no API key)
- Results show: similarity %, coloured type badge, file path, **human-readable description** (extracted symbol names), token count
- Clicking any result **switches to the Graph panel** and highlights that node

### Architecture

- Displays `graphmind-out/ARCHITECTURE.md` rendered as rich HTML
- **Generate** button streams live progress via SSE while `graphmind arch` runs
- Covers: directory tree, language breakdown, entry points, core modules, god nodes, community clusters, data-flow summary

### Docs & Wiki

- **Report tab** — displays `GRAPH_REPORT.md` (god nodes, surprising connections, community analysis)
- **Wiki tabs** — one tab per community page from `graphmind-out/wiki/`
- Three generate buttons: `Report`, `Wiki`, `Generate All` — each streams live progress

### Sessions

- Chronological list of past Claude Code sessions with token totals
- Click any session to expand its **full action timeline** (tool, input, token estimate, timestamp)

### AI Chat

- Ask natural-language questions about your codebase
- Answers are **grounded in the graph**: relevant files and symbols are semantically retrieved and injected as context
- Responses **stream token-by-token** (SSE)
- Full **multi-turn conversation history** (last 10 turns sent as context)
- Markdown rendered inline (code blocks, tables, lists)

---

## 9. MCP Server

GraphMind exposes a full **Model Context Protocol** server over stdio, compatible with Cursor, Windsurf, GitHub Copilot Workspaces, Codex, and Claude Code's built-in MCP support.

### Start

```bash
graphmind mcp
```

### Configure in your editor

**Cursor / Windsurf** — add to your MCP settings:

```json
{
  "mcpServers": {
    "graphmind": {
      "command": "graphmind",
      "args": ["mcp"]
    }
  }
}
```

**Claude Code** — add to `.claude/settings.json`:

```json
{
  "mcpServers": {
    "graphmind": {
      "command": "node",
      "args": ["/path/to/graphmind/dist/bin/graphmind.js", "mcp"]
    }
  }
}
```

### Available MCP tools

| Tool | Description |
|---|---|
| `search` | Semantic search across files and symbols |
| `blast_radius` | Find all files that depend on a given file |
| `get_symbols` | List symbols (functions, classes…) in a file or across the project |
| `call_chain` | Show transitive call graph for a function |
| `callers` | List direct callers of a function |
| `stats` | Return graph statistics (node and relationship counts) |
| `list_functions` | List all functions with signatures, grouped by file |

---

## 10. Documentation Generation

GraphMind can generate four types of documentation from the graph — no manual writing required.

### Architecture document

```bash
graphmind arch
# → graphmind-out/ARCHITECTURE.md
```

Covers:
- README excerpt
- Directory structure with file counts
- Language breakdown table
- Symbol type summary
- Entry points (most-imported files)
- Core modules (most depended-upon)
- God nodes (files with unusually high connectivity)
- Community clusters (detected by graph community analysis)
- Data flow diagram (Mermaid)

### Graph report

```bash
graphmind report
# → graphmind-out/GRAPH_REPORT.md
```

Analyses the graph topology: god nodes, orphan files, surprising cross-module connections, community statistics.

### Wiki

```bash
graphmind wiki
# → graphmind-out/wiki/<community-name>.md  (one page per community)
```

Each page covers the files and symbols within one detected community, their relationships, and inferred purpose.

### Function documentation

```bash
graphmind docs                          # all functions
graphmind docs src/api/routes.ts        # single file
graphmind docs --kind class             # only classes
graphmind docs --kind all               # all symbol types
```

Output (`graphmind-out/FUNCTION_DOCS.md`) includes:
- Quick-reference table per file (name, kind, line, async/static flags)
- Full signature block with parsed parameters and return type
- Icon badges (⚡ async, 🔒 private, 🏛 static)

### Generate everything at once

```bash
graphmind arch && graphmind report && graphmind wiki && graphmind docs
```

Or use the **⚡ Generate All** button in the Docs & Wiki panel of the web dashboard.

---

## 11. Call Chain Tracking

GraphMind builds a `CALLS` edge in the graph whenever a function calls another. This enables cross-file impact analysis.

### CLI

```bash
# Who calls `authenticate`?
graphmind call-chain authenticate

# Output:
Direct callers of "authenticate":
  src/middleware/auth.ts
  src/routes/api.ts

Full call chain (depth ≤ 4):
  → src/middleware/auth.ts (depth 1)
    → src/app.ts (depth 2)
  → src/routes/api.ts (depth 1)
    → src/server.ts (depth 2)
```

```bash
# Increase traversal depth
graphmind call-chain processPayment -d 6
```

### MCP

```json
{ "tool": "call_chain", "arguments": { "symbol": "authenticate", "depth": 4 } }
{ "tool": "callers",    "arguments": { "symbol": "authenticate" } }
```

### How it works

Tree-sitter call patterns are defined for all 10 supported languages. During indexing, each call site is extracted and stored as a `CALLS` edge between the calling file and the callee symbol name. The call-chain query uses Neo4j's variable-length path traversal (`*1..N`).

**Supported languages for call extraction:** TypeScript, JavaScript, Python, Go, Rust, Java, C++, C, Ruby, C#

---

## 12. Project Import

The web dashboard and REST API support importing projects without running `graphmind init` manually.

### Import from ZIP

`POST /api/import/zip` (multipart/form-data, field: `file`)

```bash
curl -F "file=@myproject.zip" http://localhost:7890/api/import/zip
```

GraphMind extracts the archive to a temp directory, indexes all files, and returns the project ID.

### Import from GitHub

`POST /api/import/github`

```bash
curl -X POST http://localhost:7890/api/import/github \
  -H "Content-Type: application/json" \
  -d '{"url": "https://github.com/owner/repo"}'
```

Streams SSE progress while cloning (`git clone --depth=1`) and indexing.

### Bridge status

`GET /api/bridge/status` — returns connection health, project name, and server version. Useful for editor extensions that need to verify GraphMind is reachable.

```json
{
  "ok": true,
  "version": "0.2.0",
  "projectName": "My Project",
  "projectId": "a3f2b1c9d4e5f6a7",
  "projectRoot": "/path/to/project",
  "timestamp": 1714000000000
}
```

---

## 13. Multi-Project & Multi-User Setup

GraphMind supports **unlimited projects** sharing one Neo4j instance. Every node is scoped to a `projectId`, so projects never interfere.

### Adding a second project

```bash
cd /path/to/project-b
graphmind init --name "Project B"
```

The web dashboard **project switcher** (top of the sidebar) lists all projects by name and lets you switch graphs live.

### Multiple users on the same project

Each developer runs `graphmind init` in their copy of the project. GraphMind derives a `userId` from their OS username automatically.

To override:

```bash
export GRAPHMIND_USER=alice
graphmind init
```

### Shared remote Neo4j

```dotenv
# All developers share the same DB, isolated by projectId + userId
NEO4J_URI=neo4j+s://shared.databases.neo4j.io
NEO4J_USER=neo4j
NEO4J_PASSWORD=shared-password
GRAPHMIND_USER=alice
```

---

## 14. How the Hooks Work

`graphmind init` writes two hooks into `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [{
      "matcher": "*",
      "hooks": [{ "type": "command", "command": "node \"/path/to/graphmind/dist/src/hooks/pre-tool.js\"" }]
    }],
    "PostToolUse": [{
      "matcher": "*",
      "hooks": [{ "type": "command", "command": "node \"/path/to/graphmind/dist/src/hooks/post-tool.js\"" }]
    }]
  }
}
```

### PreToolUse — before each Claude action

| Claude tool | GraphMind action |
|---|---|
| `Read` | If file was already read this session → **blocks** with a summary. Injects related files via semantic search. |
| `Write` / `Edit` | Checks content against project conventions → **blocks** on errors. Shows blast radius. |
| `Bash` | Checks for dangerous patterns. Injects relevant past bash errors. |

### PostToolUse — after each Claude action

| Claude tool | GraphMind action |
|---|---|
| `Read` | Logs action to session. Updates `File.lastAccessed`. Charges token ledger. |
| `Write` / `Edit` | Re-indexes written file (description, symbols, imports, call edges, embedding). Logs action. |
| `Bash` | Parses stderr for error patterns → auto-creates Bug nodes. Logs action. |

### Hook response format

```json
{ "decision": "continue", "context": "[GraphMind] File: src/auth.ts\n  Exports: authMiddleware, verifyToken\n  Est. tokens: 420" }
{ "decision": "block",    "reason":  "[GraphMind] Already read this session — rely on context window." }
```

---

## 15. Uninstalling / Removing Hooks

### Remove hooks from a project

Delete the GraphMind entries from `PreToolUse` and `PostToolUse` in `.claude/settings.json`, or use:

```bash
graphmind hook uninstall
```

### Remove project data

```bash
rm -rf .graphmind/
graphmind clean   # removes orphan nodes from Neo4j
```

To wipe **all** GraphMind data from Neo4j:

```cypher
-- In Neo4j Browser at http://localhost:7474
MATCH (n) DETACH DELETE n
```

### Uninstall globally

```bash
npm unlink graphmind
```

---

## 16. Troubleshooting

### `Neo4j connection FAILED`

```bash
docker start graphmind-neo4j          # Docker
curl -s http://localhost:7474         # verify it's listening
```

Check `.env` credentials — the password is case-sensitive.

---

### `graphmind: command not found`

```bash
cd /path/to/graphmind && npm link
# or run directly:
node /path/to/graphmind/dist/bin/graphmind.js init
```

---

### Hooks not firing in Claude Code

```bash
cat .claude/settings.json | grep graphmind   # confirm hooks present
ls /path/to/graphmind/dist/src/hooks/        # confirm compiled files exist
```

If you moved the GraphMind folder after `init`:

```bash
graphmind init --skip-index   # rewrites hook paths without re-indexing
```

---

### `Error: Cannot find module '...'`

The TypeScript hasn't been compiled:

```bash
cd /path/to/graphmind && npm run build
```

---

### First search is slow

The `all-MiniLM-L6-v2` model (~25 MB) downloads and caches on first use. To warm up manually:

```bash
graphmind search "warmup" 2>/dev/null || true
```

---

### AI Chat returns no response / stream hangs

- Confirm `ANTHROPIC_API_KEY` is set in `.env`
- Confirm Neo4j is running (chat requires graph context retrieval)
- Check the server log (`graphmind ui` terminal output) for API errors

---

### MCP tools not appearing in Cursor/Windsurf

```bash
graphmind mcp   # run manually to see if it starts without error
```

Confirm the `command` path in your editor's MCP config points to the compiled `dist/bin/graphmind.js`, not the TypeScript source.

---

### `ConstraintValidationFailed` on init

Run in Neo4j Browser to drop all constraints/indexes and re-init:

```cypher
CALL apoc.schema.assert({}, {})
```

Then:

```bash
graphmind init
```

---

## 17. Project Structure

```
graphmind/
├── bin/
│   └── graphmind.ts              CLI entry point (all commands)
├── src/
│   ├── graph/
│   │   ├── client.ts             Neo4j driver singleton
│   │   ├── schema.ts             Indexes + constraints (Community Edition safe)
│   │   ├── project-context.ts    projectId / projectName / userId derivation
│   │   └── queries/
│   │       ├── files.ts          File node CRUD
│   │       ├── symbols.ts        Symbol queries + getAllSymbols()
│   │       ├── calls.ts          CALLS edge store + call-chain traversal
│   │       ├── projects.ts       Project node upsert + list
│   │       ├── sessions.ts       Session lifecycle
│   │       ├── bugs.ts           Bug node CRUD
│   │       └── conventions.ts    Convention checks
│   ├── indexer/
│   │   ├── file-indexer.ts       Directory walker + human-readable description builder
│   │   └── tree-sitter-extractor.ts  25-language symbol + call-site extraction
│   ├── embeddings/
│   │   ├── local-embedder.ts     @xenova/transformers (all-MiniLM-L6-v2, no API key)
│   │   └── semantic-search.ts    Neo4j vector index queries
│   ├── hooks/
│   │   ├── pre-tool.ts           PreToolUse entry point
│   │   └── post-tool.ts          PostToolUse entry point
│   ├── handlers/                 Per-tool pre/post logic
│   ├── memory/
│   │   ├── context-engine.ts     Context injection composer
│   │   ├── session-tracker.ts    Session lifecycle
│   │   └── token-ledger.ts       Token estimation + charging
│   ├── cli/
│   │   ├── init.ts               graphmind init
│   │   ├── index-cmd.ts          graphmind index
│   │   ├── status.ts             graphmind status
│   │   ├── search.ts             graphmind search + blast-radius
│   │   ├── replay.ts             graphmind replay
│   │   ├── watch.ts              graphmind watch
│   │   ├── arch-cmd.ts           graphmind arch  ← architecture doc generator
│   │   ├── report.ts             graphmind report
│   │   ├── wiki.ts               graphmind wiki
│   │   ├── docs-cmd.ts           graphmind docs  ← function documentation
│   │   ├── hook-cmd.ts           graphmind hook install/uninstall
│   │   ├── export.ts             graphmind export
│   │   ├── clean.ts              graphmind clean
│   │   └── ui.ts                 graphmind ui
│   ├── mcp/
│   │   └── server.ts             MCP stdio server (7 tools)
│   └── web/
│       ├── server.ts             Express app + route registration
│       ├── routes/
│       │   ├── graph.ts          /api/graph — nodes, edges, projects
│       │   ├── search.ts         /api/search — semantic search + blast-radius
│       │   ├── docs.ts           /api/docs — report, wiki, arch, functions, generate-stream
│       │   ├── sessions.ts       /api/sessions — list + action timeline
│       │   ├── chat.ts           /api/chat — full + streaming AI chat
│       │   └── import.ts         /api/import — ZIP, GitHub, bridge status
│       └── public/
│           ├── index.html        Six-panel SPA
│           ├── styles.css        Dark theme design system
│           └── app.js            Cytoscape.js graph + all panel logic
├── graphmind-out/                Generated documentation (git-ignored)
│   ├── ARCHITECTURE.md
│   ├── GRAPH_REPORT.md
│   ├── FUNCTION_DOCS.md
│   └── wiki/
│       └── <community>.md
└── .graphmind/                   Per-project state (git-ignored)
    ├── config.json               projectId, projectName, userId, hook paths
    └── session.json              Current session state
```

---

## License

MIT
