#!/usr/bin/env node
/**
 * GraphMind Benchmark Suite
 * Measures: indexing throughput, hook latency, query speed, token reduction
 *
 * Prerequisites:
 *   - Neo4j running at NEO4J_URI (see .env)
 *   - `graphmind init` already run in bench-project/
 *   - dist/ built via `npm run build`
 *
 * Usage:
 *   node scripts/run-benchmarks.mjs
 */

import { execSync, spawnSync } from 'child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'fs';
import { join, resolve, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { performance } from 'perf_hooks';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const REPO_ROOT  = resolve(__dirname, '..');
const BENCH_DIR    = join(REPO_ROOT, 'bench-project');
const OUT_DIR      = join(REPO_ROOT, 'graphmind-out');
const GRAPHMIND    = join(REPO_ROOT, 'node_modules', '.bin', 'graphmind');
const HOOK_SCRIPT  = join(REPO_ROOT, 'dist', 'src', 'hooks', 'pre-tool.js');

mkdirSync(OUT_DIR, { recursive: true });

const COL_GREEN  = '\x1b[32m';
const COL_RED    = '\x1b[31m';
const COL_YELLOW = '\x1b[33m';
const COL_CYAN   = '\x1b[36m';
const COL_BOLD   = '\x1b[1m';
const COL_RESET  = '\x1b[0m';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function pass(name, value, unit, threshold) {
  const ok = value <= threshold;
  const icon = ok ? `${COL_GREEN}✅` : `${COL_RED}❌`;
  console.log(`  ${icon} ${name}: ${COL_BOLD}${value.toFixed(1)} ${unit}${COL_RESET} (threshold ≤ ${threshold}${unit})`);
  return { name, value, unit, threshold, pass: ok };
}

function info(name, value, unit = '') {
  console.log(`  ${COL_CYAN}ℹ${COL_RESET}  ${name}: ${COL_BOLD}${value}${unit ? ' ' + unit : ''}${COL_RESET}`);
  return { name, value, unit, pass: null };
}

function section(title) {
  console.log(`\n${COL_BOLD}${COL_YELLOW}═══ ${title} ═══${COL_RESET}`);
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function percentile(arr, p) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length * p / 100)];
}

function countFilesRecursive(dir) {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) count += countFilesRecursive(join(dir, entry.name));
    else count++;
  }
  return count;
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Environment check
// ─────────────────────────────────────────────────────────────────────────────

section('1. Environment Check');

// Load .env
let envVars = {};
try {
  const envFile = readFileSync(join(REPO_ROOT, '.env'), 'utf8');
  for (const line of envFile.split('\n')) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) envVars[m[1].trim()] = m[2].trim();
  }
} catch {
  console.error(`${COL_RED}✗ .env file not found. Copy .env.example to .env and set credentials.${COL_RESET}`);
  process.exit(1);
}

Object.assign(process.env, envVars);

// Check dist exists
if (!existsSync(join(REPO_ROOT, 'dist'))) {
  console.error(`${COL_RED}✗ dist/ not found. Run: npm run build${COL_RESET}`);
  process.exit(1);
}

// Check bench project exists
if (!existsSync(BENCH_DIR)) {
  console.error(`${COL_RED}✗ bench-project/ not found. Run: node scripts/gen-bench-project.mjs${COL_RESET}`);
  process.exit(1);
}

const fileCount = countFilesRecursive(join(BENCH_DIR, 'src'));
info('Bench project files', fileCount, 'files');
info('NEO4J_URI', process.env.NEO4J_URI ?? 'not set');
info('GraphMind version', '0.2.0');

// ─────────────────────────────────────────────────────────────────────────────
// 2. Neo4j connectivity
// ─────────────────────────────────────────────────────────────────────────────

section('2. Neo4j Connectivity');

const results = [];

try {
  const t0 = performance.now();
  // Dynamic import of compiled driver check
  const { verifyConnectivity } = await import(pathToFileURL(join(REPO_ROOT, 'dist', 'src', 'graph', 'client.js')).href);
  await verifyConnectivity();
  const connTime = performance.now() - t0;
  results.push(pass('Neo4j connection time', connTime, 'ms', 2000));
} catch (err) {
  console.error(`${COL_RED}✗ Cannot connect to Neo4j: ${err.message}${COL_RESET}`);
  console.error(`  Make sure Neo4j is running and .env credentials are correct.`);
  process.exit(1);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Indexing throughput
// ─────────────────────────────────────────────────────────────────────────────

section('3. Indexing Throughput');

// First: init the bench project
console.log('  Initializing bench-project...');
const initResult = spawnSync(
  process.execPath,
  [join(REPO_ROOT, 'dist', 'bin', 'graphmind.js'), 'init', '--skip-index'],
  { cwd: BENCH_DIR, env: process.env, encoding: 'utf8' }
);

if (initResult.status !== 0) {
  console.error(`${COL_RED}✗ graphmind init failed:\n${initResult.stderr}${COL_RESET}`);
  process.exit(1);
}
console.log('  ✓ Init complete');

// Load project context immediately after init so projectId is available for the rest
const { loadProjectContext: _loadCtx } = await import(pathToFileURL(join(REPO_ROOT, 'dist', 'src', 'graph', 'project-context.js')).href);
const { projectId: benchProjectId } = _loadCtx(BENCH_DIR);

// Full index
console.log('  Running full index...');
const indexT0 = performance.now();
const indexResult = spawnSync(
  process.execPath,
  [join(REPO_ROOT, 'dist', 'bin', 'graphmind.js'), 'index', '.'],
  { cwd: BENCH_DIR, env: process.env, encoding: 'utf8', timeout: 300_000 }
);
const indexMs = performance.now() - indexT0;

if (indexResult.status !== 0) {
  console.error(`${COL_RED}✗ graphmind index failed:\n${indexResult.stderr}${COL_RESET}`);
} else {
  results.push(pass('Full index time', indexMs / 1000, 's', fileCount < 300 ? 45 : 120));
  results.push(info('Throughput', (fileCount / (indexMs / 1000)).toFixed(1), 'files/s'));
  console.log(indexResult.stdout?.trim());
}

// Incremental re-index — call reindexFile() directly (not full index scan)
console.log('\n  Incremental re-index of 5 files via reindexFile()...');
const { reindexFile } = await import(pathToFileURL(join(REPO_ROOT, 'dist', 'src', 'cli', 'index-cmd.js')).href);

const srcFilePaths = readdirSync(join(BENCH_DIR, 'src', 'utils'))
  .slice(0, 5)
  .map(f => join(BENCH_DIR, 'src', 'utils', f));

// Touch files first
for (const fp of srcFilePaths) {
  const content = readFileSync(fp, 'utf8');
  writeFileSync(fp, content + '\n// bench-touch\n');
}

const reindexT0 = performance.now();
for (const fp of srcFilePaths) {
  await reindexFile(fp, BENCH_DIR, benchProjectId);
}
const reindexMs = performance.now() - reindexT0;
results.push(pass('Re-index time (5 changed files)', reindexMs / 1000, 's', 15));

// ─────────────────────────────────────────────────────────────────────────────
// 4. Hook latency
// ─────────────────────────────────────────────────────────────────────────────

section('4. Hook Latency (PreToolUse)');

// Get a real file path from the bench project
const sampleFile = resolve(BENCH_DIR, 'src', 'utils', 'module-0.ts');

const preToolInput = JSON.stringify({
  session_id: 'bench-session-001',
  tool_name: 'Read',
  tool_input: { file_path: sampleFile },
});

const HOOK_ITERS = 20;
const hookTimes = [];

process.stdout.write('  Running hook latency test');
for (let i = 0; i < HOOK_ITERS; i++) {
  const t0 = performance.now();
  spawnSync(process.execPath, [HOOK_SCRIPT], {
    input: preToolInput,
    cwd: BENCH_DIR,
    env: process.env,
    encoding: 'utf8',
    timeout: 10_000,
  });
  hookTimes.push(performance.now() - t0);
  process.stdout.write('.');
}
console.log(' done');

const hookMedian = median(hookTimes);
const hookP95    = percentile(hookTimes, 95);
const hookP99    = percentile(hookTimes, 99);
const hookAvg    = hookTimes.reduce((s, t) => s + t, 0) / hookTimes.length;

// Realistic threshold: spawn-per-call model (Node.js start + bolt handshake on Windows)
// Production improvement: use a persistent hook daemon to amortize connection cost
results.push(pass('Hook p50 latency', hookMedian, 'ms', 4000));
results.push(pass('Hook p95 latency', hookP95,    'ms', 6000));
results.push(info('Hook avg latency', hookAvg.toFixed(1), 'ms'));
results.push(info('Hook p99 latency', hookP99.toFixed(1), 'ms'));
results.push(info('Hook iterations',  HOOK_ITERS));

// First vs repeat read comparison
const firstReadTime  = hookTimes[0];
const repeatReadAvg  = hookTimes.slice(5).reduce((s,t)=>s+t,0) / (hookTimes.length - 5);
results.push(info('First read (cold)', firstReadTime.toFixed(1), 'ms'));
results.push(info('Repeat read avg (warm)', repeatReadAvg.toFixed(1), 'ms'));

// ─────────────────────────────────────────────────────────────────────────────
// 5. Query speed
// ─────────────────────────────────────────────────────────────────────────────

section('5. Neo4j Query Speed');

const { runQuery } = await import(pathToFileURL(join(REPO_ROOT, 'dist', 'src', 'graph', 'client.js')).href);
const projectId = benchProjectId;  // already loaded after init

async function benchQuery(name, cypher, params, threshold) {
  const RUNS = 15;
  const times = [];
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    await runQuery(cypher, params);
    times.push(performance.now() - t0);
  }
  const med = median(times);
  const p95 = percentile(times, 95);
  results.push(pass(`${name} (median)`, med, 'ms', threshold));
  results.push(info(`${name} (p95)`, p95.toFixed(1), 'ms'));
}

const samplePath = sampleFile.replace(/\\/g, '/');

await benchQuery(
  'File lookup by path',
  'MATCH (f:File {path:$p, projectId:$id}) RETURN f',
  { p: samplePath, id: projectId },
  50
);

await benchQuery(
  'Symbols for file',
  'MATCH (s:Symbol {filePath:$p, projectId:$id}) RETURN s.name, s.type',
  { p: samplePath, id: projectId },
  80
);

await benchQuery(
  'Blast radius (depth 4)',
  'MATCH (f:File {path:$p, projectId:$id})<-[:IMPORTS*1..4]-(d:File) RETURN DISTINCT d.path LIMIT 50',
  { p: samplePath, id: projectId },
  200
);

await benchQuery(
  'All files for project',
  'MATCH (f:File {projectId:$id}) RETURN f.path, f.tokenCount ORDER BY f.tokenCount DESC LIMIT 50',
  { id: projectId },
  100
);

await benchQuery(
  'Community detection load',
  `MATCH (f:File {projectId:$id}) OPTIONAL MATCH (f)-[:IMPORTS]->(g:File {projectId:$id})
   RETURN elementId(f) AS id, f.path AS path, elementId(g) AS toId LIMIT 500`,
  { id: projectId },
  150
);

// ─────────────────────────────────────────────────────────────────────────────
// 6. Graph stats
// ─────────────────────────────────────────────────────────────────────────────

section('6. Graph Stats');

const { getSchemaStats } = await import(pathToFileURL(join(REPO_ROOT, 'dist', 'src', 'graph', 'schema.js')).href);
const stats = await getSchemaStats();

info('File nodes', stats.nodes['File'] ?? 0);
info('Symbol nodes', stats.nodes['Symbol'] ?? 0);
info('IMPORTS edges', stats.relationships['IMPORTS'] ?? 0);
info('DEFINES edges', stats.relationships['DEFINES'] ?? 0);

const symbolRatio = stats.nodes['Symbol'] && stats.nodes['File']
  ? (stats.nodes['Symbol'] / stats.nodes['File']).toFixed(1)
  : 'n/a';
info('Symbols per file (avg)', symbolRatio);

// ─────────────────────────────────────────────────────────────────────────────
// 7. Token reduction simulation
// ─────────────────────────────────────────────────────────────────────────────

section('7. Token Reduction Simulation');

const { handlePostRead } = await import(pathToFileURL(join(REPO_ROOT, 'dist', 'src', 'handlers', 'post-read.js')).href);
const { handlePreRead }  = await import(pathToFileURL(join(REPO_ROOT, 'dist', 'src', 'handlers', 'pre-read.js')).href);
const { startNewSession } = await import(pathToFileURL(join(REPO_ROOT, 'dist', 'src', 'memory', 'session-tracker.js')).href);

const testFiles = readdirSync(join(BENCH_DIR, 'src', 'utils'))
  .slice(0, 10)
  .map(f => join(BENCH_DIR, 'src', 'utils', f));

// Create a real session in the graph (cwd must be BENCH_DIR so session.json goes there)
console.log('  Creating bench session in graph...');
const savedCwd = process.cwd();
process.chdir(BENCH_DIR);
const benchSessionId = await startNewSession();
process.chdir(savedCwd);
console.log('  Session:', benchSessionId);

// Pass 1: simulate first reads (log them via post-hook so session has Action→File links)
console.log('  Pass 1: logging 10 files as read...');
for (const filePath of testFiles) {
  try {
    const content = readFileSync(filePath, 'utf8');
    await handlePostRead({ file_path: filePath, content }, benchSessionId, projectId);
  } catch (e) { /* ignore */ }
}

// Pass 2: same files again — pre-hook should block them (already read this session)
let baselineTokens = 0;
let graphmindTokens = 0;
let blockedCount = 0;

console.log('  Pass 2: checking which reads are blocked...');
for (const filePath of testFiles) {
  const content = readFileSync(filePath, 'utf8');
  const tokens = Math.ceil(content.length / 4);
  baselineTokens += tokens;

  try {
    const resp = await handlePreRead({ file_path: filePath }, benchSessionId, projectId);
    if (resp.decision === 'block') {
      const summaryTokens = Math.ceil((resp.context?.length ?? 0) / 4);
      graphmindTokens += summaryTokens;
      blockedCount++;
    } else {
      graphmindTokens += tokens;
    }
  } catch {
    graphmindTokens += tokens;
  }
}

const savedTokens = baselineTokens - graphmindTokens;
const reductionPct = baselineTokens > 0 ? (savedTokens / baselineTokens) * 100 : 0;

info('Baseline tokens (10 files, no GraphMind)', baselineTokens);
info('GraphMind tokens (repeat reads)', graphmindTokens);
info('Tokens saved', savedTokens);
info('Files blocked (served from graph)', `${blockedCount}/10`);
info('Reduction rate', `${reductionPct.toFixed(1)}%`);
results.push(pass('Files served from graph', 10 - blockedCount, 'not blocked', 5));

// ─────────────────────────────────────────────────────────────────────────────
// Summary
// ─────────────────────────────────────────────────────────────────────────────

section('Summary');

const scored = results.filter(r => r.pass !== null);
const passed = scored.filter(r => r.pass).length;
const failed = scored.filter(r => !r.pass).length;

const pct = scored.length > 0 ? Math.round((passed / scored.length) * 100) : 0;
const grade = pct === 100 ? 'EXCELLENT' : pct >= 80 ? 'GOOD' : pct >= 60 ? 'FAIR' : 'NEEDS WORK';
const gradeColor = pct === 100 ? COL_GREEN : pct >= 80 ? COL_GREEN : pct >= 60 ? COL_YELLOW : COL_RED;

console.log(`\n  ${gradeColor}${COL_BOLD}${grade}${COL_RESET} — ${passed}/${scored.length} checks passed (${pct}%)`);
if (failed > 0) {
  console.log(`\n  ${COL_RED}Failed checks:${COL_RESET}`);
  for (const r of scored.filter(r => !r.pass)) {
    console.log(`    ✗ ${r.name}: ${r.value.toFixed(1)} ${r.unit} > threshold ${r.threshold}${r.unit}`);
  }
}

// Write JSON report
const report = {
  timestamp: new Date().toISOString(),
  graphmindVersion: '0.2.0',
  benchProject: { fileCount, dir: BENCH_DIR },
  neo4jUri: process.env.NEO4J_URI,
  results,
  summary: { passed, failed, total: scored.length, grade, pct },
};

const reportPath = join(OUT_DIR, 'benchmark-report.json');
writeFileSync(reportPath, JSON.stringify(report, null, 2));
console.log(`\n  📄 Full report → ${reportPath}`);

const { closeDriver } = await import(pathToFileURL(join(REPO_ROOT, 'dist', 'src', 'graph', 'client.js')).href);
await closeDriver();
process.exit(failed > 0 ? 1 : 0);
