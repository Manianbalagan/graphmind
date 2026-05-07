import { mkdirSync, writeFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { loadProjectContext } from '../graph/project-context.js';
import { detectCommunities, detectGodNodes, detectSurprisingConnections } from '../community/detector.js';
import { getRecentSessions } from '../graph/queries/sessions.js';
import { getOpenBugs, getAllBugs } from '../graph/queries/bugs.js';
import { getSchemaStats } from '../graph/schema.js';
import { runQuery } from '../graph/client.js';

const OUT_DIR = 'graphmind-out';

function formatDate(ts: number | { low: number; high: number }): string {
  const n = typeof ts === 'object' ? ts.low : ts;
  return n ? new Date(n).toLocaleString() : '—';
}

function badge(certainty: string): string {
  return { EXTRACTED: '🟢', INFERRED: '🟡', AMBIGUOUS: '🔴' }[certainty] ?? '⚪';
}

export async function runReport(): Promise<void> {
  const { projectId, projectRoot } = loadProjectContext();
  const outDir = resolve(projectRoot, OUT_DIR);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  console.log('Building graph report…');

  const [communities, godNodes, surprises, sessions, bugs, stats] = await Promise.all([
    detectCommunities(projectId),
    detectGodNodes(projectId, 10),
    detectSurprisingConnections(projectId, 8),
    getRecentSessions(projectId, undefined, 10),
    getAllBugs(projectId),
    getSchemaStats(),
  ]);

  // Edge certainty breakdown
  const certaintyRows = await runQuery<{ certainty: string; count: number }>(
    `MATCH ()-[r]->()
     WHERE r.certainty IS NOT NULL
     RETURN r.certainty AS certainty, count(r) AS count`,
    {}
  );

  // Token usage by session
  const totalTokens = sessions.reduce((s, r) => s + (r.totalTokens ?? 0), 0);

  // Most accessed files (strip absolute project root prefix if present)
  const rawHotFiles = await runQuery<{ path: string; accessed: number }>(
    `MATCH (a:Action)-[:ACCESSED]->(f:File {projectId: $projectId})
     RETURN f.path AS path, count(a) AS accessed
     ORDER BY accessed DESC LIMIT 10`,
    { projectId }
  );
  const rootPrefix = projectRoot.replace(/\\/g, '/') + '/';
  const hotFiles = rawHotFiles.map(f => ({
    ...f,
    path: f.path.replace(/\\/g, '/').replace(rootPrefix, ''),
    accessed: Number(f.accessed),
  }));

  // ── Build Markdown ──────────────────────────────────────────────────────────
  const now = new Date().toLocaleString();
  const lines: string[] = [];

  lines.push(`# GraphMind Graph Report`);
  lines.push(`\n*Generated: ${now} · Project: \`${projectId}\`*\n`);
  lines.push('---\n');

  // Executive summary
  lines.push('## Executive Summary\n');
  lines.push(`| Metric | Value |`);
  lines.push(`|---|---|`);
  lines.push(`| Files indexed | ${stats.nodes['File'] ?? 0} |`);
  lines.push(`| Symbols extracted | ${stats.nodes['Symbol'] ?? 0} |`);
  lines.push(`| Import edges | ${stats.relationships['IMPORTS'] ?? 0} |`);
  lines.push(`| Communities detected | ${communities.length} |`);
  lines.push(`| Sessions recorded | ${stats.nodes['Session'] ?? 0} |`);
  lines.push(`| Total tokens (last 10 sessions) | ~${totalTokens.toLocaleString()} |`);
  lines.push(`| Open bugs | ${bugs.filter((b) => b.status === 'open').length} |`);
  lines.push('');

  // Edge certainty breakdown
  if (certaintyRows.length) {
    lines.push('### Edge Certainty Breakdown\n');
    for (const row of certaintyRows) {
      lines.push(`- ${badge(row.certainty)} **${row.certainty}** — ${Number(row.count).toLocaleString()} edges`);
    }
    lines.push('');
  }

  lines.push('---\n');

  // God nodes
  lines.push('## God Nodes *(highest connectivity)*\n');
  lines.push('These files are central to the codebase. Changes here have the widest blast radius.\n');
  if (godNodes.length) {
    lines.push('| # | File | Total Edges | In | Out |');
    lines.push('|---|---|---|---|---|');
    godNodes.forEach((n, i) => {
      lines.push(`| ${i + 1} | \`${n.path}\` | **${n.totalDegree}** | ${n.inDegree} | ${n.outDegree} |`);
    });
    if (godNodes[0]) {
      lines.push(`\n> 💡 **Suggested question:** *"Walk me through how \`${godNodes[0].path}\` is used across the codebase."*`);
    }
  } else {
    lines.push('*No import edges found. Run `graphmind index --embeddings` first.*');
  }
  lines.push('\n---\n');

  // Communities
  lines.push('## Detected Communities\n');
  lines.push(`${communities.length} logical clusters found by label propagation on the import graph.\n`);
  communities.forEach((c, i) => {
    lines.push(`### ${i + 1}. \`${c.name}\``);
    lines.push(`*${c.files.length} files · ${c.symbolCount} symbols · ~${c.totalTokens.toLocaleString()} tokens*\n`);
    lines.push('**Files:**');
    for (const f of c.files.slice(0, 8)) lines.push(`- \`${f.path}\``);
    if (c.files.length > 8) lines.push(`- *…and ${c.files.length - 8} more*`);
    if (c.topSymbols.length) {
      lines.push(`\n**Key symbols:** ${c.topSymbols.slice(0, 5).join(', ')}`);
    }
    lines.push('');
  });

  lines.push('---\n');

  // Surprising connections
  if (surprises.length) {
    lines.push('## Surprising Connections\n');
    lines.push('Files with high semantic similarity but **no direct import relationship**. Potential refactoring targets or shared patterns.\n');
    lines.push('| File A | File B | Similarity |');
    lines.push('|---|---|---|');
    for (const s of surprises) {
      lines.push(`| \`${s.pathA}\` | \`${s.pathB}\` | ${(s.confidence * 100).toFixed(0)}% |`);
    }
    lines.push('');
    lines.push('---\n');
  }

  // Hot files
  if (hotFiles.length) {
    lines.push('## Most Accessed Files *(by Claude this session)*\n');
    hotFiles.forEach((f, i) => {
      lines.push(`${i + 1}. \`${f.path}\` — accessed **${f.accessed}** times`);
    });
    lines.push('\n---\n');
  }

  // Bug log
  if (bugs.length) {
    lines.push('## Bug Log\n');
    const open = bugs.filter((b) => b.status === 'open');
    const resolved = bugs.filter((b) => b.status === 'resolved');
    lines.push(`${open.length} open · ${resolved.length} resolved\n`);
    for (const b of open.slice(0, 10)) {
      lines.push(`- 🔴 ${b.description.slice(0, 120)}`);
    }
    lines.push('\n---\n');
  }

  // Sessions
  if (sessions.length) {
    lines.push('## Recent Sessions\n');
    lines.push('| Session | User | Started | Tokens |');
    lines.push('|---|---|---|---|');
    for (const s of sessions) {
      lines.push(`| \`${s.id.slice(0, 8)}\` | ${s.userId} | ${formatDate(s.startedAt)} | ~${s.totalTokens.toLocaleString()} |`);
    }
    lines.push('');
  }

  // Suggested questions
  lines.push('---\n');
  lines.push('## Suggested Questions to Ask Your Codebase\n');
  if (godNodes[0]) lines.push(`- *"What does \`${godNodes[0].path}\` export and who depends on it?"*`);
  if (communities[0]) lines.push(`- *"Explain the architecture of the \`${communities[0].name}\` module."*`);
  if (surprises[0])   lines.push(`- *"Why do \`${surprises[0].pathA}\` and \`${surprises[0].pathB}\` solve similar problems without sharing code?"*`);
  lines.push(`- *"Which files have the most open bugs?"*`);
  lines.push(`- *"What is the blast radius if I change the most connected file?"*`);

  const markdown = lines.join('\n');
  const reportPath = resolve(outDir, 'GRAPH_REPORT.md');
  writeFileSync(reportPath, markdown);
  console.log(`\nReport written to ${reportPath}`);
  console.log(`  ${communities.length} communities · ${godNodes.length} god nodes · ${surprises.length} surprising connections`);
}
