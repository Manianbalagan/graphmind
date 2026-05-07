import { readdirSync, statSync, readFileSync, existsSync } from 'fs';
import { join, extname, relative } from 'path';
import { upsertFile } from '../graph/queries/files.js';
import { getSupportedExtensions } from './tree-sitter-extractor.js';

// Core text/config extensions beyond what tree-sitter parses structurally
const EXTRA_EXTENSIONS = new Set([
  '.json', '.yaml', '.yml', '.toml', '.md', '.txt', '.css', '.scss', '.html', '.env',
]);

const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.nuxt',
  'coverage', '__pycache__', '.mypy_cache', 'target', 'vendor',
  '.graphmind', '.wolf', 'graphmind-out',
]);

export function estimateTokens(content: string): number {
  return Math.ceil(content.length / 4);
}

function detectLanguage(ext: string): string {
  const map: Record<string, string> = {
    '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.jsx': 'jsx',
    '.mjs': 'javascript', '.cjs': 'javascript',
    '.py': 'python', '.rb': 'ruby', '.go': 'go', '.rs': 'rust',
    '.java': 'java', '.cs': 'csharp', '.cpp': 'cpp', '.cc': 'cpp',
    '.cxx': 'cpp', '.c': 'c', '.h': 'c', '.hpp': 'cpp',
    '.json': 'json', '.yaml': 'yaml', '.yml': 'yaml',
    '.md': 'markdown', '.css': 'css', '.scss': 'scss',
    '.html': 'html', '.toml': 'toml',
  };
  return map[ext] ?? 'text';
}

function buildDescription(content: string, language: string): string {
  const lines = content.split('\n');

  // Markdown: use the first heading
  if (language === 'markdown') {
    const heading = lines.find((l) => l.startsWith('#'));
    if (heading) return heading.replace(/^#+\s*/, '').slice(0, 160);
  }

  // Collect exported / top-level names
  const names: string[] = [];

  if (language === 'typescript' || language === 'javascript') {
    // Named exports
    const exports = lines
      .filter((l) => l.match(/^export\s+(async\s+)?(function|class|const|interface|type|enum)\s+\w/))
      .slice(0, 5)
      .map((l) => {
        const m = l.match(/^export\s+(?:async\s+)?(?:function|class|const|interface|type|enum)\s+(\w+)/);
        return m?.[1] ?? '';
      })
      .filter(Boolean);
    names.push(...exports);

    // Arrow function exports: export const foo = ...
    const arrows = lines
      .filter((l) => l.match(/^export\s+const\s+\w+\s*=/))
      .slice(0, 3)
      .map((l) => { const m = l.match(/^export\s+const\s+(\w+)/); return m?.[1] ?? ''; })
      .filter(Boolean);
    names.push(...arrows);
  }

  if (language === 'python') {
    const defs = lines
      .filter((l) => l.match(/^(def |class |async def )/))
      .slice(0, 5)
      .map((l) => { const m = l.match(/^(?:async\s+)?(?:def|class)\s+(\w+)/); return m?.[1] ?? ''; })
      .filter(Boolean);
    names.push(...defs);
  }

  if (language === 'go' || language === 'rust') {
    const defs = lines
      .filter((l) => l.match(/^(pub fn |fn |func |type |struct |impl )/))
      .slice(0, 5)
      .map((l) => { const m = l.match(/\b(\w+)\s*[({<]/); return m?.[1] ?? ''; })
      .filter(Boolean);
    names.push(...defs);
  }

  // Deduplicate and build description
  const unique = [...new Set(names)].slice(0, 6);
  if (unique.length) return unique.join(', ');

  // Fallback: first non-empty, non-comment line
  const firstLine = lines.find((l) => {
    const t = l.trim();
    return t.length > 5 && !t.startsWith('//') && !t.startsWith('#') && !t.startsWith('*');
  }) ?? '';
  return firstLine.slice(0, 160);
}

function getSupportedSet(): Set<string> {
  const s = new Set(getSupportedExtensions());
  for (const e of EXTRA_EXTENSIONS) s.add(e);
  return s;
}

let supportedSet: Set<string> | null = null;

export async function indexFile(absolutePath: string, projectRoot: string, projectId: string): Promise<void> {
  if (!existsSync(absolutePath)) return;
  if (!supportedSet) supportedSet = getSupportedSet();
  const ext = extname(absolutePath).toLowerCase();
  if (!supportedSet.has(ext)) return;

  const stat = statSync(absolutePath);
  const content = readFileSync(absolutePath, 'utf-8');
  const language = detectLanguage(ext);
  const relativePath = relative(projectRoot, absolutePath).replace(/\\/g, '/');

  await upsertFile({
    path: relativePath,
    projectId,
    description: buildDescription(content, language),
    tokenCount: estimateTokens(content),
    language,
    lastModified: stat.mtimeMs,
  });
}

export async function indexDirectory(
  dir: string,
  projectRoot: string,
  projectId: string,
  onProgress?: (path: string) => void
): Promise<number> {
  if (!supportedSet) supportedSet = getSupportedSet();
  let count = 0;

  async function walk(current: string): Promise<void> {
    const entries = readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORE_DIRS.has(entry.name)) await walk(fullPath);
      } else if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase();
        if (supportedSet!.has(ext)) {
          await indexFile(fullPath, projectRoot, projectId);
          onProgress?.(fullPath);
          count++;
        }
      }
    }
  }

  await walk(dir);
  return count;
}
