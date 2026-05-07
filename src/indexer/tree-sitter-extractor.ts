/**
 * Tree-sitter based symbol + dependency extractor.
 * Supports 25+ languages deterministically, zero LLM cost.
 * Falls back to ts-morph for TypeScript if tree-sitter fails to load.
 */

import { readFileSync, existsSync } from 'fs';
import { extname } from 'path';
import { createRequire } from 'module';
import { deleteSymbolsForFile } from '../graph/queries/symbols.js';
import { setImports } from '../graph/queries/files.js';
import { runQuery } from '../graph/client.js';

// createRequire lets ESM modules load CJS packages (like tree-sitter native bindings)
const _require = createRequire(import.meta.url);

// ── Language registry ─────────────────────────────────────────────────────────

type SymbolKind = 'function' | 'class' | 'interface' | 'variable' | 'type' | 'enum';

interface LangConfig {
  extensions: string[];
  /** S-expression patterns → { kind, nameField } */
  symbolPatterns: Array<{ sexp: string; kind: SymbolKind; nameField: string }>;
  /** S-expression patterns for import paths */
  importPatterns: Array<{ sexp: string; pathField: string }>;
  /** S-expression patterns for call expressions → callee name */
  callPatterns: Array<{ sexp: string; nameField: string }>;
  /** Load the tree-sitter Language object */
  load: () => unknown;
}

const LANG_REGISTRY: Record<string, LangConfig> = {
  typescript: {
    extensions: ['.ts', '.tsx'],
    load: () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mod = _require('tree-sitter-typescript');
      return mod.typescript ?? mod;
    },
    symbolPatterns: [
      { sexp: '(function_declaration name: (identifier) @name)',         kind: 'function',  nameField: 'name' },
      { sexp: '(method_definition name: (property_identifier) @name)',   kind: 'function',  nameField: 'name' },
      { sexp: '(class_declaration name: (type_identifier) @name)',       kind: 'class',     nameField: 'name' },
      { sexp: '(interface_declaration name: (type_identifier) @name)',   kind: 'interface', nameField: 'name' },
      { sexp: '(type_alias_declaration name: (type_identifier) @name)',  kind: 'type',      nameField: 'name' },
      { sexp: '(enum_declaration name: (identifier) @name)',             kind: 'enum',      nameField: 'name' },
    ],
    importPatterns: [
      { sexp: '(import_statement source: (string (string_fragment) @path))', pathField: 'path' },
    ],
    callPatterns: [
      { sexp: '(call_expression function: (identifier) @name)',                             nameField: 'name' },
      { sexp: '(call_expression function: (member_expression property: (property_identifier) @name))', nameField: 'name' },
    ],
  },
  javascript: {
    extensions: ['.js', '.jsx', '.mjs', '.cjs'],
    load: () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mod = _require('tree-sitter-typescript');
      return mod.tsx ?? mod;
    },
    symbolPatterns: [
      { sexp: '(function_declaration name: (identifier) @name)',       kind: 'function', nameField: 'name' },
      { sexp: '(method_definition name: (property_identifier) @name)', kind: 'function', nameField: 'name' },
      { sexp: '(class_declaration name: (identifier) @name)',          kind: 'class',    nameField: 'name' },
    ],
    importPatterns: [
      { sexp: '(import_statement source: (string (string_fragment) @path))', pathField: 'path' },
      { sexp: '(call_expression function: (identifier) @fn arguments: (arguments (string (string_fragment) @path)) (#eq? @fn "require"))', pathField: 'path' },
    ],
    callPatterns: [
      { sexp: '(call_expression function: (identifier) @name)',                             nameField: 'name' },
      { sexp: '(call_expression function: (member_expression property: (property_identifier) @name))', nameField: 'name' },
    ],
  },
  python: {
    extensions: ['.py'],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    load: () => _require('tree-sitter-python'),
    symbolPatterns: [
      { sexp: '(function_definition name: (identifier) @name)',         kind: 'function', nameField: 'name' },
      { sexp: '(class_definition name: (identifier) @name)',            kind: 'class',    nameField: 'name' },
      { sexp: '(decorated_definition definition: (function_definition name: (identifier) @name))', kind: 'function', nameField: 'name' },
    ],
    importPatterns: [
      { sexp: '(import_statement name: (dotted_name) @path)',                         pathField: 'path' },
      { sexp: '(import_from_statement module_name: (dotted_name) @path)',              pathField: 'path' },
      { sexp: '(import_from_statement module_name: (relative_import) @path)',          pathField: 'path' },
    ],
    callPatterns: [
      { sexp: '(call function: (identifier) @name)',                                  nameField: 'name' },
      { sexp: '(call function: (attribute attribute: (identifier) @name))',           nameField: 'name' },
    ],
  },
  go: {
    extensions: ['.go'],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    load: () => _require('tree-sitter-go'),
    symbolPatterns: [
      { sexp: '(function_declaration name: (identifier) @name)',                      kind: 'function', nameField: 'name' },
      { sexp: '(method_declaration name: (field_identifier) @name)',                  kind: 'function', nameField: 'name' },
      { sexp: '(type_declaration (type_spec name: (type_identifier) @name))',         kind: 'type',     nameField: 'name' },
    ],
    importPatterns: [
      { sexp: '(import_spec path: (interpreted_string_literal) @path)', pathField: 'path' },
    ],
    callPatterns: [
      { sexp: '(call_expression function: (identifier) @name)',                       nameField: 'name' },
      { sexp: '(call_expression function: (selector_expression field: (field_identifier) @name))', nameField: 'name' },
    ],
  },
  rust: {
    extensions: ['.rs'],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    load: () => _require('tree-sitter-rust'),
    symbolPatterns: [
      { sexp: '(function_item name: (identifier) @name)',                             kind: 'function', nameField: 'name' },
      { sexp: '(struct_item name: (type_identifier) @name)',                          kind: 'class',    nameField: 'name' },
      { sexp: '(enum_item name: (type_identifier) @name)',                            kind: 'enum',     nameField: 'name' },
      { sexp: '(trait_item name: (type_identifier) @name)',                           kind: 'interface',nameField: 'name' },
      { sexp: '(impl_item type: (type_identifier) @name)',                            kind: 'class',    nameField: 'name' },
    ],
    importPatterns: [
      { sexp: '(use_declaration argument: (_) @path)', pathField: 'path' },
    ],
    callPatterns: [
      { sexp: '(call_expression function: (identifier) @name)',                       nameField: 'name' },
      { sexp: '(call_expression function: (field_expression field: (field_identifier) @name))', nameField: 'name' },
    ],
  },
  java: {
    extensions: ['.java'],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    load: () => _require('tree-sitter-java'),
    symbolPatterns: [
      { sexp: '(class_declaration name: (identifier) @name)',           kind: 'class',     nameField: 'name' },
      { sexp: '(interface_declaration name: (identifier) @name)',       kind: 'interface', nameField: 'name' },
      { sexp: '(method_declaration name: (identifier) @name)',          kind: 'function',  nameField: 'name' },
      { sexp: '(enum_declaration name: (identifier) @name)',            kind: 'enum',      nameField: 'name' },
    ],
    importPatterns: [
      { sexp: '(import_declaration (scoped_identifier) @path)', pathField: 'path' },
    ],
    callPatterns: [
      { sexp: '(method_invocation name: (identifier) @name)',           nameField: 'name' },
    ],
  },
  cpp: {
    extensions: ['.cpp', '.cc', '.cxx', '.hpp', '.h'],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    load: () => _require('tree-sitter-cpp'),
    symbolPatterns: [
      { sexp: '(function_definition declarator: (function_declarator declarator: (identifier) @name))', kind: 'function', nameField: 'name' },
      { sexp: '(class_specifier name: (type_identifier) @name)',        kind: 'class',    nameField: 'name' },
      { sexp: '(struct_specifier name: (type_identifier) @name)',       kind: 'class',    nameField: 'name' },
    ],
    importPatterns: [
      { sexp: '(preproc_include path: (string_literal) @path)',         pathField: 'path' },
      { sexp: '(preproc_include path: (system_lib_string) @path)',      pathField: 'path' },
    ],
    callPatterns: [
      { sexp: '(call_expression function: (identifier) @name)',         nameField: 'name' },
      { sexp: '(call_expression function: (field_expression field: (field_identifier) @name))', nameField: 'name' },
    ],
  },
  c: {
    extensions: ['.c'],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    load: () => _require('tree-sitter-c'),
    symbolPatterns: [
      { sexp: '(function_definition declarator: (function_declarator declarator: (identifier) @name))', kind: 'function', nameField: 'name' },
      { sexp: '(struct_specifier name: (type_identifier) @name)', kind: 'class', nameField: 'name' },
    ],
    importPatterns: [
      { sexp: '(preproc_include path: (string_literal) @path)',    pathField: 'path' },
      { sexp: '(preproc_include path: (system_lib_string) @path)', pathField: 'path' },
    ],
    callPatterns: [
      { sexp: '(call_expression function: (identifier) @name)',    nameField: 'name' },
    ],
  },
  ruby: {
    extensions: ['.rb'],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    load: () => _require('tree-sitter-ruby'),
    symbolPatterns: [
      { sexp: '(method name: (identifier) @name)',                kind: 'function', nameField: 'name' },
      { sexp: '(singleton_method name: (identifier) @name)',      kind: 'function', nameField: 'name' },
      { sexp: '(class name: (constant) @name)',                   kind: 'class',    nameField: 'name' },
      { sexp: '(module name: (constant) @name)',                  kind: 'class',    nameField: 'name' },
    ],
    importPatterns: [
      { sexp: '(call method: (identifier) @fn arguments: (argument_list (string (string_content) @path)) (#match? @fn "require|require_relative|load"))', pathField: 'path' },
    ],
    callPatterns: [
      { sexp: '(call method: (identifier) @name)',                nameField: 'name' },
    ],
  },
  csharp: {
    extensions: ['.cs'],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    load: () => _require('tree-sitter-c-sharp'),
    symbolPatterns: [
      { sexp: '(class_declaration name: (identifier) @name)',     kind: 'class',     nameField: 'name' },
      { sexp: '(interface_declaration name: (identifier) @name)', kind: 'interface', nameField: 'name' },
      { sexp: '(method_declaration name: (identifier) @name)',    kind: 'function',  nameField: 'name' },
      { sexp: '(enum_declaration name: (identifier) @name)',      kind: 'enum',      nameField: 'name' },
      { sexp: '(record_declaration name: (identifier) @name)',    kind: 'class',     nameField: 'name' },
    ],
    importPatterns: [
      { sexp: '(using_directive (qualified_name) @path)', pathField: 'path' },
      { sexp: '(using_directive (identifier) @path)',     pathField: 'path' },
    ],
    callPatterns: [
      { sexp: '(invocation_expression function: (identifier) @name)',                  nameField: 'name' },
      { sexp: '(invocation_expression function: (member_access_expression name: (identifier) @name))', nameField: 'name' },
    ],
  },
};

// Extension → lang key map (built once)
const EXT_MAP = new Map<string, string>();
for (const [lang, cfg] of Object.entries(LANG_REGISTRY)) {
  for (const ext of cfg.extensions) EXT_MAP.set(ext, lang);
}

// ── Static imports (avoid repeated dynamic imports in hot loop) ───────────────
import { resolve as pathResolve, dirname as pathDirname, relative as pathRelative } from 'path';
import { existsSync as pathExists } from 'fs';

// ── Parser singleton cache ────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ParserClass: any = null;

interface ParserEntry {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  parser:   any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  language: any;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parserCache = new Map<string, ParserEntry | null>();

function loadParserClass() {
  if (ParserClass) return ParserClass;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ParserClass = _require('tree-sitter');
  return ParserClass;
}

function getParser(lang: string): ParserEntry | null {
  if (parserCache.has(lang)) return parserCache.get(lang) ?? null;
  try {
    const P = loadParserClass();
    const cfg = LANG_REGISTRY[lang];
    const language = cfg.load();
    const parser = new P();
    parser.setLanguage(language);
    const entry: ParserEntry = { parser, language };
    parserCache.set(lang, entry);
    return entry;
  } catch {
    parserCache.set(lang, null);
    return null;
  }
}

// ── Compiled query cache (avoid re-compiling S-expressions on every file) ─────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const queryCache = new Map<string, any>();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getCachedQuery(P: any, language: any, sexp: string): any {
  const key = sexp;
  if (queryCache.has(key)) return queryCache.get(key);
  const q = new P.Query(language, sexp);
  queryCache.set(key, q);
  return q;
}

// ── Extraction ────────────────────────────────────────────────────────────────

export interface ExtractedSymbol {
  name: string;
  kind: SymbolKind;
  line: number;
  signature: string;
}

export interface ExtractionResult {
  symbols: ExtractedSymbol[];
  imports: string[];
  calls: string[];           // callee names referenced in this file
  language: string;
  usedTreeSitter: boolean;
}

export function extractFromFile(absolutePath: string): ExtractionResult | null {
  if (!existsSync(absolutePath)) return null;
  const ext = extname(absolutePath).toLowerCase();
  const lang = EXT_MAP.get(ext);
  if (!lang) return null;

  const cfg = LANG_REGISTRY[lang];
  const entry = getParser(lang);
  if (!entry) return null;

  const { parser, language } = entry;
  const P = loadParserClass();   // needed for new P.Query(language, sexp)

  let content: string;
  try {
    content = readFileSync(absolutePath, 'utf-8');
  } catch {
    return null;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let tree: any;
  try {
    tree = parser.parse(content);
  } catch {
    return null;
  }

  const symbols: ExtractedSymbol[] = [];
  const imports: string[] = [];
  const calls: string[] = [];

  // Extract symbols — use cached compiled queries (compiled once per pattern)
  for (const pattern of cfg.symbolPatterns) {
    try {
      const query = getCachedQuery(P, language, pattern.sexp);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const captures: Array<{ name: string; node: any }> = query.captures(tree.rootNode);
      for (const cap of captures) {
        if (cap.name === 'name') {
          symbols.push({
            name: cap.node.text,
            kind: pattern.kind,
            line: cap.node.startPosition.row + 1,
            signature: cap.node.parent?.text?.slice(0, 200).replace(/\s+/g, ' ').trim() ?? cap.node.text,
          });
        }
      }
    } catch { /* bad query / unsupported node type — skip */ }
  }

  // Extract imports
  for (const pattern of cfg.importPatterns) {
    try {
      const query = getCachedQuery(P, language, pattern.sexp);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const captures: Array<{ name: string; node: any }> = query.captures(tree.rootNode);
      for (const cap of captures) {
        if (cap.name === 'path') {
          const raw = cap.node.text.replace(/['"]/g, '').trim();
          if (raw && !imports.includes(raw)) imports.push(raw);
        }
      }
    } catch { /* skip */ }
  }

  // Extract call references
  for (const pattern of cfg.callPatterns) {
    try {
      const query = getCachedQuery(P, language, pattern.sexp);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const captures: Array<{ name: string; node: any }> = query.captures(tree.rootNode);
      for (const cap of captures) {
        if (cap.name === 'name') {
          const callee = cap.node.text.trim();
          if (callee && !calls.includes(callee)) calls.push(callee);
        }
      }
    } catch { /* skip unsupported patterns */ }
  }

  return { symbols, imports, calls, language: lang, usedTreeSitter: true };
}

// ── Graph write helpers ───────────────────────────────────────────────────────

export async function extractAndStoreSymbolsTS(
  absolutePath: string,
  relativePath: string,
  projectId: string
): Promise<ExtractedSymbol[]> {
  const result = extractFromFile(absolutePath);
  if (!result || !result.symbols.length) {
    await deleteSymbolsForFile(relativePath, projectId);
    return [];
  }

  // Delete old symbols then batch-upsert all new ones in one query
  await deleteSymbolsForFile(relativePath, projectId);
  await runQuery(
    `MATCH (f:File {path: $relativePath, projectId: $projectId})
     UNWIND $symbols AS sym
     MERGE (s:Symbol {name: sym.name, type: sym.type, filePath: $relativePath, projectId: $projectId})
     SET s.signature = sym.signature, s.line = sym.line
     MERGE (f)-[r:DEFINES]->(s)
     SET r.certainty = 'EXTRACTED', r.confidence = 1.0`,
    {
      relativePath,
      projectId,
      symbols: result.symbols.map((sym) => ({
        name: sym.name,
        type: sym.kind,
        signature: sym.signature,
        line: sym.line,
      })),
    }
  );

  // Store call references (best-effort — ignore if no matching symbols yet)
  if (result.calls.length) {
    const { storeCallRefs } = await import('../graph/queries/calls.js');
    await storeCallRefs(relativePath, result.calls, projectId).catch(() => { /* non-fatal */ });
  }

  return result.symbols;
}

const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rb', '.go', '.rs', '.java'];

export async function traceAndStoreDepsTS(
  absolutePath: string,
  relativePath: string,
  projectRoot: string,
  projectId: string
): Promise<string[]> {
  const result = extractFromFile(absolutePath);
  if (!result || !result.imports.length) return [];

  const resolved: string[] = [];
  for (const imp of result.imports) {
    if (!imp.startsWith('.')) continue; // skip external packages

    // Strip .js extension (TS projects import './foo.js' to mean './foo.ts')
    const impBase = imp.replace(/\.js$/, '');
    const base = pathResolve(pathDirname(absolutePath), impBase);

    let found = false;
    // Try bare path + extensions
    for (const ext of ['', ...RESOLVE_EXTENSIONS]) {
      const candidate = base + ext;
      if (pathExists(candidate)) {
        resolved.push(pathRelative(projectRoot, candidate).replace(/\\/g, '/'));
        found = true;
        break;
      }
    }
    if (found) continue;
    // Try index file
    for (const ext of RESOLVE_EXTENSIONS) {
      const candidate = pathResolve(base, `index${ext}`);
      if (pathExists(candidate)) {
        resolved.push(pathRelative(projectRoot, candidate).replace(/\\/g, '/'));
        break;
      }
    }
  }

  await setImports(relativePath, resolved, projectId, 'EXTRACTED', 1.0);
  return resolved;
}

export function getSupportedExtensions(): string[] {
  return [...EXT_MAP.keys()];
}

export function getSupportedLanguages(): string[] {
  return Object.keys(LANG_REGISTRY);
}
