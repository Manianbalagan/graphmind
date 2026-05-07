import { runQuery } from '../client.js';

export interface SymbolNode {
  name: string;
  type: 'function' | 'class' | 'interface' | 'variable' | 'type' | 'enum';
  signature: string;
  filePath: string;
  projectId: string;
  line: number;
}

export async function upsertSymbol(symbol: SymbolNode, certainty = 'EXTRACTED', confidence = 1.0): Promise<void> {
  await runQuery(
    `MATCH (f:File {path: $filePath, projectId: $projectId})
     MERGE (s:Symbol {name: $name, type: $type, filePath: $filePath, projectId: $projectId})
     SET s.signature = $signature, s.line = $line
     MERGE (f)-[r:DEFINES]->(s)
     SET r.certainty = $certainty, r.confidence = $confidence`,
    { ...symbol as unknown as Record<string, unknown>, certainty, confidence }
  );
}

export async function updateSymbolEmbedding(
  name: string, filePath: string, type: string, projectId: string, embedding: number[]
): Promise<void> {
  await runQuery(
    `MATCH (s:Symbol {name: $name, filePath: $filePath, type: $type, projectId: $projectId})
     SET s.embedding = $embedding`,
    { name, filePath, type, projectId, embedding }
  );
}

export async function deleteSymbolsForFile(filePath: string, projectId: string): Promise<void> {
  await runQuery(
    `MATCH (s:Symbol {filePath: $filePath, projectId: $projectId}) DETACH DELETE s`,
    { filePath, projectId }
  );
}

export async function getSymbolsForFile(filePath: string, projectId: string): Promise<SymbolNode[]> {
  return runQuery<SymbolNode>(
    `MATCH (f:File {path: $filePath, projectId: $projectId})-[:DEFINES]->(s:Symbol)
     RETURN s.name AS name, s.type AS type, coalesce(s.signature,'') AS signature,
            s.filePath AS filePath, s.projectId AS projectId, coalesce(s.line, 0) AS line`,
    { filePath, projectId }
  );
}

export async function getAllSymbols(
  projectId: string,
  kind?: string
): Promise<SymbolNode[]> {
  const filter = kind && kind !== 'all' ? ' AND s.type = $kind' : '';
  return runQuery<SymbolNode>(
    `MATCH (f:File {projectId: $projectId})-[:DEFINES]->(s:Symbol)
     WHERE s.projectId = $projectId${filter}
     RETURN s.name AS name, s.type AS type, coalesce(s.signature,'') AS signature,
            s.filePath AS filePath, s.projectId AS projectId, coalesce(s.line, 0) AS line
     ORDER BY s.filePath, s.line`,
    { projectId, kind: kind ?? '' }
  );
}
