import { Project } from 'ts-morph';
import { readFileSync, existsSync } from 'fs';
import { resolve, dirname, relative } from 'path';
import { setImports } from '../graph/queries/files.js';

const project = new Project({ useInMemoryFileSystem: false, skipAddingFilesFromTsConfig: true });
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

function resolveImport(importPath: string, fromFile: string, projectRoot: string): string | null {
  if (!importPath.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), importPath);
  for (const ext of ['', ...EXTENSIONS]) {
    const candidate = base + ext;
    if (existsSync(candidate)) return relative(projectRoot, candidate).replace(/\\/g, '/');
  }
  for (const ext of EXTENSIONS) {
    const candidate = resolve(base, `index${ext}`);
    if (existsSync(candidate)) return relative(projectRoot, candidate).replace(/\\/g, '/');
  }
  return null;
}

export async function traceAndStoreDependencies(
  absolutePath: string,
  relativePath: string,
  projectRoot: string,
  projectId: string
): Promise<string[]> {
  if (!existsSync(absolutePath)) return [];
  const ext = absolutePath.split('.').pop()?.toLowerCase();
  if (!ext || !['ts', 'tsx', 'js', 'jsx', 'mjs'].includes(ext)) return [];

  const content = readFileSync(absolutePath, 'utf-8');
  let sourceFile;
  try {
    sourceFile = project.createSourceFile(absolutePath, content, { overwrite: true });
  } catch {
    return [];
  }

  const imports: string[] = [];
  for (const decl of sourceFile.getImportDeclarations()) {
    const resolved = resolveImport(decl.getModuleSpecifierValue(), absolutePath, projectRoot);
    if (resolved) imports.push(resolved);
  }

  const requireRegex = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let match;
  while ((match = requireRegex.exec(content)) !== null) {
    const resolved = resolveImport(match[1], absolutePath, projectRoot);
    if (resolved && !imports.includes(resolved)) imports.push(resolved);
  }

  await setImports(relativePath, imports, projectId);
  return imports;
}
