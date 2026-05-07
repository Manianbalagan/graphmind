/**
 * graphmind arch
 * Generates graphmind-out/ARCHITECTURE.md — a complete human-readable document
 * describing how the repo is structured, its entry points, module dependencies,
 * community clusters, and most-connected files.
 */

import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'fs';
import { resolve, relative, dirname, basename } from 'path';
import { loadProjectContext } from '../graph/project-context.js';
import { runQuery } from '../graph/client.js';
import { getAllFiles, getBlastRadius } from '../graph/queries/files.js';
import { getAllSymbols } from '../graph/queries/symbols.js';
import { getProject } from '../graph/queries/projects.js';
import { detectCommunities, detectGodNodes } from '../community/detector.js';

const OUT_DIR = 'graphmind-out';

// ── Helpers ───────────────────────────────────────────────────────────────────

function readmeSnippet(projectRoot: string): string {
  for (const name of ['README.md', 'readme.md', 'README.txt']) {
    const p = resolve(projectRoot, name);
    if (existsSync(p)) {
      const content = readFileSync(p, 'utf-8');
      // Return first meaningful paragraph (up to 600 chars)
      const paragraphs = content.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
      return paragraphs.slice(0, 3).join('\n\n').slice(0, 600);
    }
  }
  return '';
}

interface DirStat { path: string; files: number; tokens: number; languages: string[] }

function groupByDirectory(files: Array<{ path: string; tokenCount: number; language: string }>): DirStat[] {
  const map = new Map<string, DirStat>();
  for (const f of files) {
    const dir = dirname(f.path) || '.';
    if (!map.has(dir)) map.set(dir, { path: dir, files: 0, tokens: 0, languages: [] });
    const s = map.get(dir)!;
    s.files++;
    s.tokens += f.tokenCount ?? 0;
    if (f.language && !s.languages.includes(f.language)) s.languages.push(f.language);
  }
  return [...map.values()].sort((a, b) => b.files - a.files);
}

interface ImportEdge { from: string; to: string }

async function getImportEdges(projectId: string): Promise<ImportEdge[]> {
  return runQuery<ImportEdge>(
    `MATCH (a:File {projectId:$projectId})-[:IMPORTS]->(b:File {projectId:$projectId})
     RETURN a.path AS from, b.path AS to LIMIT 2000`,
    { projectId }
  );
}

function topImporters(edges: ImportEdge[]): Array<{ path: string; count: number }> {
  const map = new Map<string, number>();
  for (const e of edges) map.set(e.from, (map.get(e.from) ?? 0) + 1);
  return [...map.entries()].map(([path, count]) => ({ path, count }))
    .sort((a, b) => b.count - a.count).slice(0, 10);
}

function topImported(edges: ImportEdge[]): Array<{ path: string; count: number }> {
  const map = new Map<string, number>();
  for (const e of edges) map.set(e.to, (map.get(e.to) ?? 0) + 1);
  return [...map.entries()].map(([path, count]) => ({ path, count }))
    .sort((a, b) => b.count - a.count).slice(0, 10);
}

// ── Document builder ──────────────────────────────────────────────────────────

export async function runArch(opts: { output?: string } = {}): Promise<void> {
  const { projectId, projectName, projectRoot } = loadProjectContext();
  const now = new Date().toISOString().slice(0, 10);

  console.log(`Building architecture doc for ${projectName}…`);

  const [files, symbols, importEdges, godNodes, communities, graphProject] = await Promise.all([
    getAllFiles(projectId),
    getAllSymbols(projectId),
    getImportEdges(projectId),
    detectGodNodes(projectId, 10),
    detectCommunities(projectId),
    getProject(projectId),
  ]);

  const readme = readmeSnippet(projectRoot);
  const dirs = groupByDirectory(files);
  const totalTokens = files.reduce((s, f) => s + (f.tokenCount ?? 0), 0);
  const langCounts: Record<string, number> = {};
  for (const f of files) langCounts[f.language] = (langCounts[f.language] ?? 0) + 1;
  const topLangs = Object.entries(langCounts).sort((a, b) => b[1] - a[1]);

  const symbolsByKind: Record<string, number> = {};
  for (const s of symbols) symbolsByKind[s.type] = (symbolsByKind[s.type] ?? 0) + 1;

  const lines: string[] = [];

  // ── Header ──
  lines.push(`# ${projectName} — Architecture`);
  lines.push('');
  lines.push(`> Generated on **${now}** · ${files.length} files · ${symbols.length} symbols · ~${totalTokens.toLocaleString()} tokens`);
  lines.push('');

  // ── Overview ──
  if (readme) {
    lines.push('## Overview');
    lines.push('');
    lines.push(readme);
    lines.push('');
  }

  // ── Summary stats ──
  lines.push('## At a Glance');
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('|--------|-------|');
  lines.push(`| Total files | ${files.length} |`);
  lines.push(`| Total symbols | ${symbols.length} |`);
  lines.push(`| Estimated tokens | ~${totalTokens.toLocaleString()} |`);
  lines.push(`| Primary language | ${topLangs[0]?.[0] ?? '—'} |`);
  lines.push(`| Module communities | ${communities.length} |`);
  lines.push(`| Import edges | ${importEdges.length} |`);
  lines.push('');

  // ── Languages ──
  lines.push('## Languages');
  lines.push('');
  lines.push('| Language | Files |');
  lines.push('|----------|-------|');
  for (const [lang, count] of topLangs) {
    lines.push(`| ${lang} | ${count} |`);
  }
  lines.push('');

  // ── Symbol types ──
  lines.push('## Symbol Breakdown');
  lines.push('');
  lines.push('| Kind | Count |');
  lines.push('|------|-------|');
  for (const [kind, count] of Object.entries(symbolsByKind).sort((a, b) => b[1] - a[1])) {
    lines.push(`| ${kind} | ${count} |`);
  }
  lines.push('');

  // ── Directory structure ──
  lines.push('## Directory Structure');
  lines.push('');
  lines.push('| Directory | Files | ~Tokens | Languages |');
  lines.push('|-----------|-------|---------|-----------|');
  for (const d of dirs.slice(0, 30)) {
    lines.push(`| \`${d.path}\` | ${d.files} | ${d.tokens.toLocaleString()} | ${d.languages.join(', ')} |`);
  }
  if (dirs.length > 30) lines.push(`| *(+${dirs.length - 30} more dirs)* | | | |`);
  lines.push('');

  // ── Entry points (most-importing files) ──
  const importers = topImporters(importEdges);
  if (importers.length) {
    lines.push('## Entry Points *(files that import the most)*');
    lines.push('');
    lines.push('| File | Imports |');
    lines.push('|------|---------|');
    for (const e of importers) {
      lines.push(`| \`${e.path}\` | ${e.count} |`);
    }
    lines.push('');
  }

  // ── Most imported (core modules) ──
  const imported = topImported(importEdges);
  if (imported.length) {
    lines.push('## Core Modules *(most imported files)*');
    lines.push('');
    lines.push('| File | Imported by |');
    lines.push('|------|-------------|');
    for (const e of imported) {
      lines.push(`| \`${e.path}\` | ${e.count} files |`);
    }
    lines.push('');
  }

  // ── God nodes ──
  if (godNodes.length) {
    lines.push('## God Nodes *(highest total connections)*');
    lines.push('');
    lines.push('| File | Connections |');
    lines.push('|------|-------------|');
    for (const g of godNodes) {
      lines.push(`| \`${g.path}\` | ${g.totalDegree} |`);
    }
    lines.push('');
  }

  // ── Communities ──
  if (communities.length) {
    lines.push('## Module Communities');
    lines.push('');
    lines.push('Each community is a cluster of tightly coupled files detected via graph analysis.');
    lines.push('');
    lines.push('| Community | Files | Symbols | ~Tokens |');
    lines.push('|-----------|-------|---------|---------|');
    for (const c of communities) {
      lines.push(`| **${c.name || 'root'}** | ${c.files.length} | ${c.symbolCount} | ${c.totalTokens.toLocaleString()} |`);
    }
    lines.push('');

    // Per-community detail (top 5)
    lines.push('### Community Details');
    lines.push('');
    for (const c of communities.slice(0, 5)) {
      lines.push(`#### ${c.name || 'root'}`);
      lines.push('');
      lines.push(`*${c.files.length} files · ${c.symbolCount} symbols*`);
      lines.push('');
      const topFiles = c.files.slice(0, 8);
      for (const f of topFiles) {
        lines.push(`- \`${f.path}\` (~${f.tokenCount} tokens)`);
      }
      if (c.files.length > 8) lines.push(`- *(+${c.files.length - 8} more)*`);
      lines.push('');
    }
  }

  // ── Data flow — derived from actual import graph ──
  lines.push('## Data Flow');
  lines.push('');
  lines.push('*Derived from import graph analysis of this repository.*');
  lines.push('');

  // Build a simplified Mermaid flowchart from the top import edges
  // Nodes: the top 5 entry points (most outgoing imports) → their top imported targets
  const entryPoints  = topImporters(importEdges).slice(0, 5);
  const coreModules  = topImported(importEdges).slice(0, 6);
  const corePathSet  = new Set(coreModules.map(m => m.path));

  if (entryPoints.length && coreModules.length) {
    // Short label: last 2 path segments, no extension
    const label = (p: string) => p.replace(/\\/g, '/').split('/').slice(-2).join('/')
                                   .replace(/\.[^.]+$/, '');

    lines.push('```mermaid');
    lines.push('flowchart TD');

    // Core module nodes
    for (const m of coreModules) {
      const id  = 'C' + coreModules.indexOf(m);
      const lbl = label(m.path);
      lines.push(`    ${id}["🔷 ${lbl}\\n(imported by ${m.count})"]`);
    }

    // Entry point nodes + edges to their core targets
    const entryEdges = importEdges.filter(e =>
      entryPoints.some(ep => ep.path === e.from) && corePathSet.has(e.to)
    );
    for (const ep of entryPoints) {
      const eid  = 'E' + entryPoints.indexOf(ep);
      const lbl  = label(ep.path);
      lines.push(`    ${eid}["📄 ${lbl}\\n(imports ${ep.count})"]`);
    }

    // Draw edges
    const drawn = new Set<string>();
    for (const e of entryEdges) {
      const eid = 'E' + entryPoints.findIndex(ep => ep.path === e.from);
      const cid = 'C' + coreModules.findIndex(m => m.path === e.to);
      const key = `${eid}->${cid}`;
      if (!drawn.has(key)) { lines.push(`    ${eid} --> ${cid}`); drawn.add(key); }
    }

    lines.push('```');
    lines.push('');

    // Text summary
    lines.push('### Key Import Chains');
    lines.push('');
    for (const ep of entryPoints.slice(0, 3)) {
      const targets = importEdges
        .filter(e => e.from === ep.path && corePathSet.has(e.to))
        .map(e => '`' + label(e.to) + '`')
        .slice(0, 4);
      if (targets.length) {
        lines.push(`- \`${label(ep.path)}\` → ${targets.join(' → ')}`);
      }
    }
    lines.push('');
  } else {
    // Fallback: show top import chains as plain text
    lines.push('*Not enough import data to render a flow diagram. Run `graphmind index` first.*');
    lines.push('');
  }
  lines.push('---');
  lines.push(`*Generated by [GraphMind](https://github.com/graphmind) — ${now}*`);

  const content = lines.join('\n');

  const outDir = resolve(projectRoot, OUT_DIR);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  const outputPath = opts.output ? resolve(opts.output) : resolve(outDir, 'ARCHITECTURE.md');
  writeFileSync(outputPath, content);

  console.log(`\nArchitecture doc written to ${outputPath}`);
  console.log(`  ${files.length} files · ${communities.length} communities · ${importEdges.length} import edges`);
}
