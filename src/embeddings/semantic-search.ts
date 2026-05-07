import { runQuery } from '../graph/queries/../client.js';
import { embed } from './local-embedder.js';
import { updateFileEmbedding } from '../graph/queries/files.js';
import { updateSymbolEmbedding } from '../graph/queries/symbols.js';
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

export interface SearchResult {
  path: string;
  description: string;
  tokenCount: number;
  score: number;
}

export interface SymbolSearchResult {
  name: string;
  type: string;
  signature: string;
  filePath: string;
  score: number;
}

export async function indexFileEmbedding(relativePath: string, projectRoot: string, projectId: string): Promise<void> {
  const absolutePath = resolve(projectRoot, relativePath);
  if (!existsSync(absolutePath)) return;
  const content = readFileSync(absolutePath, 'utf-8').slice(0, 1000);
  const text = `${relativePath} ${content}`;
  const embedding = await embed(text);
  await updateFileEmbedding(relativePath, projectId, embedding);
}

export async function indexSymbolEmbedding(
  name: string, type: string, signature: string, filePath: string, projectId: string
): Promise<void> {
  const text = `${type} ${name} in ${filePath}: ${signature}`;
  const embedding = await embed(text);
  await updateSymbolEmbedding(name, filePath, type, projectId, embedding);
}

export async function searchFiles(query: string, limit = 5, projectId?: string): Promise<SearchResult[]> {
  try {
    const embedding = await embed(query);
    const rows = await runQuery<SearchResult>(
      `CALL db.index.vector.queryNodes('file_embeddings', $limit, $embedding)
       YIELD node, score
       WHERE $projectId IS NULL OR node.projectId = $projectId
       RETURN node.path AS path, node.description AS description,
              node.tokenCount AS tokenCount, score`,
      { limit, embedding, projectId: projectId ?? null }
    );
    return rows;
  } catch {
    // Embedder not loaded or vector index not populated — fall back to text search
    try {
      return await runQuery<SearchResult>(
        `MATCH (f:File)
         WHERE ($projectId IS NULL OR f.projectId = $projectId)
           AND (toLower(f.path) CONTAINS toLower($query)
             OR toLower(coalesce(f.description,'')) CONTAINS toLower($query))
         RETURN f.path AS path, coalesce(f.description,'') AS description,
                coalesce(f.tokenCount, 0) AS tokenCount, 0.5 AS score
         LIMIT toInteger($limit)`,
        { query, limit, projectId: projectId ?? null }
      );
    } catch {
      return [];
    }
  }
}

export async function searchSymbols(query: string, limit = 5, projectId?: string): Promise<SymbolSearchResult[]> {
  try {
    const embedding = await embed(query);
    const rows = await runQuery<SymbolSearchResult>(
      `CALL db.index.vector.queryNodes('symbol_embeddings', $limit, $embedding)
       YIELD node, score
       WHERE $projectId IS NULL OR node.projectId = $projectId
       RETURN node.name AS name, node.type AS type, node.signature AS signature,
              node.filePath AS filePath, score`,
      { limit, embedding, projectId: projectId ?? null }
    );
    return rows;
  } catch {
    try {
      return await runQuery<SymbolSearchResult>(
        `MATCH (s:Symbol)
         WHERE ($projectId IS NULL OR s.projectId = $projectId)
           AND (toLower(s.name) CONTAINS toLower($query)
             OR toLower(s.signature) CONTAINS toLower($query)
             OR toLower(s.type) CONTAINS toLower($query))
         RETURN s.name AS name, s.type AS type, s.signature AS signature,
                s.filePath AS filePath, 0.5 AS score
         LIMIT toInteger($limit)`,
        { query, limit, projectId: projectId ?? null }
      );
    } catch {
      return [];
    }
  }
}
