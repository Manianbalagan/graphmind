import { runQuery } from '../client.js';

export interface FileNode {
  path: string;
  projectId: string;
  description: string;
  tokenCount: number;
  language: string;
  lastModified: number;
  lastAccessed: number;
}

export async function upsertFile(file: Omit<FileNode, 'lastAccessed'>): Promise<void> {
  await runQuery(
    `MERGE (f:File {path: $path, projectId: $projectId})
     SET f.description = $description,
         f.tokenCount  = $tokenCount,
         f.language    = $language,
         f.lastModified = $lastModified`,
    file as unknown as Record<string, unknown>
  );
}

export async function updateFileEmbedding(path: string, projectId: string, embedding: number[]): Promise<void> {
  await runQuery(
    `MATCH (f:File {path: $path, projectId: $projectId}) SET f.embedding = $embedding`,
    { path, projectId, embedding }
  );
}

export async function updateFileAccessed(path: string, projectId: string, timestamp: number): Promise<void> {
  await runQuery(
    `MATCH (f:File {path: $path, projectId: $projectId}) SET f.lastAccessed = $timestamp`,
    { path, projectId, timestamp }
  );
}

export async function getFile(path: string, projectId: string): Promise<FileNode | null> {
  const rows = await runQuery<FileNode>(
    `MATCH (f:File {path: $path, projectId: $projectId})
     RETURN f.path AS path, f.projectId AS projectId,
            coalesce(f.description,'') AS description,
            coalesce(f.tokenCount, 0)  AS tokenCount,
            coalesce(f.language,'')    AS language,
            coalesce(f.lastModified,0) AS lastModified,
            coalesce(f.lastAccessed,0) AS lastAccessed`,
    { path, projectId }
  );
  return rows.length ? rows[0] : null;
}

export async function getAllFiles(projectId: string): Promise<FileNode[]> {
  const rows = await runQuery<FileNode>(
    `MATCH (f:File {projectId: $projectId})
     RETURN f.path AS path, f.projectId AS projectId,
            coalesce(f.description,'') AS description,
            coalesce(f.tokenCount, 0)  AS tokenCount,
            coalesce(f.language,'')    AS language,
            coalesce(f.lastModified,0) AS lastModified,
            coalesce(f.lastAccessed,0) AS lastAccessed`,
    { projectId }
  );
  return rows;
}

export async function deleteFile(path: string, projectId: string): Promise<void> {
  await runQuery(
    `MATCH (f:File {path: $path, projectId: $projectId}) DETACH DELETE f`,
    { path, projectId }
  );
}

export async function getFilesAccessedInSession(sessionId: string, projectId: string): Promise<string[]> {
  const rows = await runQuery<{ path: string }>(
    `MATCH (s:Session {id: $sessionId, projectId: $projectId})-[:CONTAINS]->(a:Action)-[:ACCESSED]->(f:File)
     RETURN DISTINCT f.path AS path`,
    { sessionId, projectId }
  );
  return rows.map((r) => r.path);
}

export async function getFileImports(path: string, projectId: string): Promise<string[]> {
  const rows = await runQuery<{ target: string }>(
    `MATCH (f:File {path: $path, projectId: $projectId})-[:IMPORTS]->(t:File)
     RETURN t.path AS target`,
    { path, projectId }
  );
  return rows.map((r) => r.target);
}

export async function getBlastRadius(path: string, projectId: string): Promise<string[]> {
  const rows = await runQuery<{ path: string }>(
    `MATCH (f:File {path: $path, projectId: $projectId})<-[:IMPORTS*1..10]-(dep:File {projectId: $projectId})
     RETURN DISTINCT dep.path AS path`,
    { path, projectId }
  );
  return rows.map((r) => r.path);
}

export type EdgeCertainty = 'EXTRACTED' | 'INFERRED' | 'AMBIGUOUS';

export async function setImports(
  fromPath: string,
  toPaths: string[],
  projectId: string,
  certainty: EdgeCertainty = 'EXTRACTED',
  confidence = 1.0
): Promise<void> {
  await runQuery(
    `MATCH (f:File {path: $fromPath, projectId: $projectId})-[r:IMPORTS]->() DELETE r`,
    { fromPath, projectId }
  );
  if (!toPaths.length) return;
  await runQuery(
    `MATCH (f:File {path: $fromPath, projectId: $projectId})
     UNWIND $toPaths AS toPath
     MERGE (t:File {path: toPath, projectId: $projectId})
     MERGE (f)-[r:IMPORTS]->(t)
     SET r.certainty = $certainty, r.confidence = $confidence`,
    { fromPath, toPaths, projectId, certainty, confidence }
  );
}

export async function setRelatedTo(
  fromPath: string,
  toPath: string,
  projectId: string,
  confidence: number
): Promise<void> {
  const certainty: EdgeCertainty = confidence >= 0.75 ? 'INFERRED' : 'AMBIGUOUS';
  await runQuery(
    `MERGE (a:File {path: $fromPath, projectId: $projectId})
     MERGE (b:File {path: $toPath,   projectId: $projectId})
     MERGE (a)-[r:RELATED_TO]->(b)
     SET r.certainty = $certainty, r.confidence = $confidence`,
    { fromPath, toPath, projectId, certainty, confidence }
  );
}
