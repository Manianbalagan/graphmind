import { mkdirSync, writeFileSync, existsSync } from 'fs';
import { resolve, relative } from 'path';
import { loadProjectContext } from '../graph/project-context.js';
import { getAllSymbols, getSymbolsForFile, SymbolNode } from '../graph/queries/symbols.js';

const OUT_DIR = 'graphmind-out';

// ── Signature parsing ─────────────────────────────────────────────────────────

interface ParsedSignature {
  params: string[];
  returnType: string;
  isAsync: boolean;
  isStatic: boolean;
  clean: string;
}

function parseSignature(raw: string, kind: string): ParsedSignature {
  const isAsync  = /\basync\b/.test(raw);
  const isStatic = /\bstatic\b/.test(raw);

  // Strip body: everything from the first `{` (unless inside < > or ( ))
  let sig = raw.replace(/\{[\s\S]*$/, '').trim();
  sig = sig.replace(/\s+/g, ' ').trim();

  // Extract parameters: content between first ( ... )
  const paramMatch = sig.match(/\(([^)]*)\)/);
  let params: string[] = [];
  if (paramMatch && paramMatch[1].trim()) {
    params = paramMatch[1]
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        // Trim access modifiers (readonly, private, public, protected)
        return p.replace(/^(private|public|protected|readonly)\s+/g, '');
      });
  }

  // Extract return type: text after ): or => before {
  let returnType = '';
  const retMatch = sig.match(/\)\s*:\s*(.+)$/);
  if (retMatch) returnType = retMatch[1].trim();
  else if (kind === 'function' || kind === 'method') returnType = 'void';

  return { params, returnType, isAsync, isStatic, clean: sig };
}

// ── Markdown builders ─────────────────────────────────────────────────────────

function badge(label: string): string {
  const colors: Record<string, string> = {
    function:  'ℹ',
    class:     '🔷',
    interface: '📐',
    type:      '🔖',
    enum:      '📋',
  };
  return colors[label] ?? '•';
}

function formatSymbolDetail(sym: SymbolNode): string {
  const lines: string[] = [];
  const parsed = parseSignature(sym.signature ?? '', sym.type);
  const icon = badge(sym.type);

  lines.push(`### ${icon} \`${sym.name}\``);
  lines.push('');

  // Meta row
  const meta: string[] = [`**Type:** ${sym.type}`, `**Line:** ${sym.line}`];
  if (parsed.isAsync)  meta.push('**async**');
  if (parsed.isStatic) meta.push('**static**');
  lines.push(meta.join(' · '));
  lines.push('');

  // Parameters table
  if (parsed.params.length) {
    lines.push('**Parameters**');
    lines.push('');
    lines.push('| # | Parameter |');
    lines.push('|---|-----------|');
    parsed.params.forEach((p, i) => {
      lines.push(`| ${i + 1} | \`${p}\` |`);
    });
    lines.push('');
  }

  // Return type
  if (parsed.returnType && parsed.returnType !== 'void') {
    lines.push(`**Returns:** \`${parsed.returnType}\``);
    lines.push('');
  }

  // Full signature block
  if (sym.signature && sym.signature.trim()) {
    const sig = sym.signature.length > 400
      ? sym.signature.slice(0, 397) + '…'
      : sym.signature;
    lines.push('**Signature**');
    lines.push('');
    lines.push('```typescript');
    lines.push(sig);
    lines.push('```');
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  return lines.join('\n');
}

function buildQuickRefTable(syms: SymbolNode[]): string {
  const lines: string[] = [
    '| Symbol | Kind | Line |',
    '|--------|------|------|',
  ];
  for (const sym of syms) {
    lines.push(`| [\`${sym.name}\`](#${sym.name.toLowerCase().replace(/[^a-z0-9]/g, '')}) | ${sym.type} | ${sym.line} |`);
  }
  return lines.join('\n');
}

function buildDocs(
  symbols: SymbolNode[],
  kindLabel: string,
  projectRoot: string,
  projectName: string
): string {
  const now = new Date().toISOString().slice(0, 10);
  const grouped = new Map<string, SymbolNode[]>();
  for (const sym of symbols) {
    const arr = grouped.get(sym.filePath) ?? [];
    arr.push(sym);
    grouped.set(sym.filePath, arr);
  }

  // Count by type for summary
  const countByType: Record<string, number> = {};
  for (const sym of symbols) countByType[sym.type] = (countByType[sym.type] ?? 0) + 1;

  const lines: string[] = [];

  // ── Header ──────────────────────────────────────────────────────────────────
  lines.push(`# ${projectName} — Function Documentation`);
  lines.push('');
  lines.push(`> Project: **${projectName}** · Generated on **${now}** · ${symbols.length} symbol${symbols.length !== 1 ? 's' : ''} across ${grouped.size} file${grouped.size !== 1 ? 's' : ''}`);
  lines.push('');
  lines.push('---');
  lines.push('');

  // ── Summary table ────────────────────────────────────────────────────────────
  lines.push('## Summary');
  lines.push('');
  lines.push('| Kind | Count |');
  lines.push('|------|-------|');
  for (const [type, count] of Object.entries(countByType).sort()) {
    lines.push(`| ${badge(type)} ${type} | ${count} |`);
  }
  lines.push(`| **Total** | **${symbols.length}** |`);
  lines.push('');
  lines.push('---');
  lines.push('');

  // ── Table of Contents ────────────────────────────────────────────────────────
  lines.push('## Table of Contents');
  lines.push('');
  for (const [filePath, syms] of grouped) {
    const rel = relative(projectRoot, filePath).replace(/\\/g, '/');
    const anchor = rel.replace(/[^a-z0-9]/gi, '-').toLowerCase().replace(/-+/g, '-').replace(/^-|-$/g, '');
    lines.push(`- [\`${rel}\`](#${anchor}) — ${syms.length} symbol${syms.length !== 1 ? 's' : ''}`);
  }
  lines.push('');
  lines.push('---');
  lines.push('');

  // ── Per-file sections ────────────────────────────────────────────────────────
  for (const [filePath, syms] of grouped) {
    const rel = relative(projectRoot, filePath).replace(/\\/g, '/');
    const anchor = rel.replace(/[^a-z0-9]/gi, '-').toLowerCase().replace(/-+/g, '-').replace(/^-|-$/g, '');

    lines.push(`## \`${rel}\` {#${anchor}}`);
    lines.push('');
    lines.push(`*${syms.length} symbol${syms.length !== 1 ? 's' : ''}*`);
    lines.push('');

    // Quick reference table
    lines.push('### Quick Reference');
    lines.push('');
    lines.push(buildQuickRefTable(syms));
    lines.push('');

    // Detailed entries
    lines.push('### Details');
    lines.push('');
    for (const sym of syms) {
      lines.push(formatSymbolDetail(sym));
    }
  }

  return lines.join('\n');
}

// ── CLI entry point ───────────────────────────────────────────────────────────

export async function runDocs(
  filePath: string | undefined,
  opts: { kind?: string; output?: string }
): Promise<void> {
  const { projectId, projectName, projectRoot } = loadProjectContext();
  const kind = (opts.kind ?? 'function');

  let symbols: SymbolNode[];

  if (filePath) {
    const abs = resolve(projectRoot, filePath);
    const rel = relative(projectRoot, abs).replace(/\\/g, '/');
    console.log(`Loading symbols for ${rel}…`);
    const all = await getSymbolsForFile(rel, projectId);
    symbols = kind === 'all' ? all : all.filter((s) => s.type === kind);
  } else {
    console.log(`Loading ${kind === 'all' ? 'all symbols' : kind + 's'} from graph…`);
    symbols = await getAllSymbols(projectId, kind === 'all' ? undefined : kind);
  }

  if (!symbols.length) {
    console.log(`No ${kind === 'all' ? 'symbols' : kind + 's'} found. Run \`graphmind index\` first.`);
    return;
  }

  const content = buildDocs(symbols, kind, projectRoot, projectName);

  const outDir = resolve(projectRoot, OUT_DIR);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  const outputPath = opts.output ? resolve(opts.output) : resolve(outDir, 'FUNCTION_DOCS.md');
  writeFileSync(outputPath, content);

  const fileCount = new Set(symbols.map((s) => s.filePath)).size;
  console.log(`\nDocumentation written to ${outputPath}`);
  console.log(`  ${symbols.length} symbol${symbols.length !== 1 ? 's' : ''} across ${fileCount} file${fileCount !== 1 ? 's' : ''}`);
}
