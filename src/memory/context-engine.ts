import { getFile, getFilesAccessedInSession, getBlastRadius } from '../graph/queries/files.js';
import { searchFiles } from '../embeddings/semantic-search.js';
import { searchSimilarBugs } from '../graph/queries/bugs.js';
import { checkViolations } from '../graph/queries/conventions.js';

export async function buildReadContext(
  filePath: string,
  sessionId: string,
  projectId: string
): Promise<{ alreadyRead: boolean; context: string }> {
  const [fileNode, alreadyAccessedPaths, similar] = await Promise.all([
    getFile(filePath, projectId),
    getFilesAccessedInSession(sessionId, projectId),
    searchFiles(filePath, 3, projectId),
  ]);

  const alreadyRead = alreadyAccessedPaths.includes(filePath);
  const lines: string[] = [];

  if (fileNode) {
    lines.push(`[GraphMind] File: ${filePath}`);
    lines.push(`  Description: ${fileNode.description}`);
    lines.push(`  Est. tokens: ${fileNode.tokenCount}`);
    lines.push(`  Language: ${fileNode.language}`);
  }

  if (alreadyRead) {
    lines.push(`  ⚠ Already read this session — rely on context window instead of re-reading.`);
  }

  const related = similar.filter((r) => r.path !== filePath);
  if (related.length) {
    lines.push(`  Related files:`);
    for (const r of related) {
      lines.push(`    • ${r.path} (${r.tokenCount} tokens) — ${r.description}`);
    }
  }

  return { alreadyRead, context: lines.join('\n') };
}

export async function buildWriteContext(
  filePath: string,
  proposedContent: string,
  projectId: string
): Promise<{ violations: string[]; bugWarnings: string[]; context: string }> {
  const [violations, bugs, blast] = await Promise.all([
    checkViolations(proposedContent, projectId),
    searchSimilarBugs(proposedContent.slice(0, 100), projectId),
    getBlastRadius(filePath, projectId),
  ]);

  const lines: string[] = [`[GraphMind] Pre-write check: ${filePath}`];

  const errorViolations = violations.filter((v) => v.severity === 'error').map((v) => v.rule);
  const warnViolations  = violations.filter((v) => v.severity === 'warn').map((v) => v.rule);

  if (errorViolations.length) lines.push(`  ❌ Convention errors: ${errorViolations.join(', ')}`);
  if (warnViolations.length)  lines.push(`  ⚠ Convention warnings: ${warnViolations.join(', ')}`);
  if (bugs.length) {
    lines.push(`  🐛 Similar past bugs:`);
    for (const b of bugs.slice(0, 2)) lines.push(`    • ${b.description} → ${b.solution || 'unresolved'}`);
  }
  if (blast.length) {
    lines.push(`  📡 Blast radius — changing this file affects:`);
    for (const dep of blast.slice(0, 5)) lines.push(`    • ${dep}`);
  }

  return {
    violations: errorViolations,
    bugWarnings: bugs.map((b) => b.description),
    context: lines.join('\n'),
  };
}

export async function buildBashContext(command: string, projectId: string): Promise<string> {
  const bugs = await searchSimilarBugs(command.slice(0, 80), projectId);
  if (!bugs.length) return '';
  const lines = [`[GraphMind] Similar past bash issues:`];
  for (const b of bugs.slice(0, 2)) lines.push(`  • ${b.description} → ${b.solution || 'unresolved'}`);
  return lines.join('\n');
}
