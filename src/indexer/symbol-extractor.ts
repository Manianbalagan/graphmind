import { Project, SyntaxKind } from 'ts-morph';
import { readFileSync, existsSync } from 'fs';
import { deleteSymbolsForFile, upsertSymbol, SymbolNode } from '../graph/queries/symbols.js';

const project = new Project({ useInMemoryFileSystem: false, skipAddingFilesFromTsConfig: true });

function getSignature(node: { getText(): string }): string {
  return node.getText().slice(0, 200).replace(/\s+/g, ' ').trim();
}

export async function extractAndStoreSymbols(
  absolutePath: string,
  relativePath: string,
  projectId: string
): Promise<SymbolNode[]> {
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

  const symbols: SymbolNode[] = [];

  for (const fn of sourceFile.getFunctions()) {
    symbols.push({ name: fn.getName() ?? '(anonymous)', type: 'function', signature: getSignature(fn), filePath: relativePath, projectId, line: fn.getStartLineNumber() });
  }
  for (const cls of sourceFile.getClasses()) {
    symbols.push({ name: cls.getName() ?? '(anonymous)', type: 'class', signature: getSignature(cls), filePath: relativePath, projectId, line: cls.getStartLineNumber() });
    for (const method of cls.getMethods()) {
      symbols.push({ name: `${cls.getName()}.${method.getName()}`, type: 'function', signature: getSignature(method), filePath: relativePath, projectId, line: method.getStartLineNumber() });
    }
  }
  for (const iface of sourceFile.getInterfaces()) {
    symbols.push({ name: iface.getName(), type: 'interface', signature: getSignature(iface), filePath: relativePath, projectId, line: iface.getStartLineNumber() });
  }
  for (const typeAlias of sourceFile.getTypeAliases()) {
    symbols.push({ name: typeAlias.getName(), type: 'type', signature: getSignature(typeAlias), filePath: relativePath, projectId, line: typeAlias.getStartLineNumber() });
  }
  for (const en of sourceFile.getEnums()) {
    symbols.push({ name: en.getName(), type: 'enum', signature: getSignature(en), filePath: relativePath, projectId, line: en.getStartLineNumber() });
  }
  for (const varStmt of sourceFile.getVariableStatements()) {
    if (varStmt.isExported()) {
      for (const decl of varStmt.getDeclarations()) {
        const init = decl.getInitializer();
        const isArrowFn = init?.getKind() === SyntaxKind.ArrowFunction;
        symbols.push({ name: decl.getName(), type: isArrowFn ? 'function' : 'variable', signature: getSignature(varStmt), filePath: relativePath, projectId, line: varStmt.getStartLineNumber() });
      }
    }
  }

  await deleteSymbolsForFile(relativePath, projectId);
  for (const sym of symbols) await upsertSymbol(sym);
  return symbols;
}
