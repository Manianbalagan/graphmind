import { runQuery } from '../client.js';
import { randomUUID } from 'crypto';

export interface BugNode {
  id: string;
  projectId: string;
  description: string;
  status: 'open' | 'resolved';
  solution: string;
  createdAt: number;
  resolvedAt?: number;
}

export async function createBug(description: string, projectId: string, filePath?: string): Promise<string> {
  const id = randomUUID();
  await runQuery(
    `CREATE (b:Bug {id: $id, projectId: $projectId, description: $description, status: 'open', solution: '', createdAt: $createdAt})`,
    { id, projectId, description, createdAt: Date.now() }
  );
  if (filePath) {
    await runQuery(
      `MATCH (b:Bug {id: $id}), (f:File {path: $filePath, projectId: $projectId})
       MERGE (b)-[:OCCURRED_IN]->(f)`,
      { id, filePath, projectId }
    );
  }
  return id;
}

export async function resolveBug(id: string, solution: string, sessionId?: string): Promise<void> {
  await runQuery(
    `MATCH (b:Bug {id: $id}) SET b.status = 'resolved', b.solution = $solution, b.resolvedAt = $resolvedAt`,
    { id, solution, resolvedAt: Date.now() }
  );
  if (sessionId) {
    await runQuery(
      `MATCH (b:Bug {id: $id}), (s:Session {id: $sessionId}) MERGE (b)-[:FIXED_IN]->(s)`,
      { id, sessionId }
    );
  }
}

const BUG_FIELDS = `b.id AS id, b.projectId AS projectId, b.description AS description,
            b.status AS status, b.solution AS solution,
            b.createdAt AS createdAt, b.resolvedAt AS resolvedAt`;

export async function getOpenBugs(projectId: string): Promise<BugNode[]> {
  return runQuery<BugNode>(
    `MATCH (b:Bug {status: 'open', projectId: $projectId}) RETURN ${BUG_FIELDS} ORDER BY b.createdAt DESC`,
    { projectId }
  );
}

export async function getAllBugs(projectId: string): Promise<BugNode[]> {
  return runQuery<BugNode>(
    `MATCH (b:Bug {projectId: $projectId}) RETURN ${BUG_FIELDS} ORDER BY b.createdAt DESC`,
    { projectId }
  );
}

export async function searchSimilarBugs(description: string, projectId: string): Promise<BugNode[]> {
  return runQuery<BugNode>(
    `MATCH (b:Bug {projectId: $projectId})
     WHERE b.description CONTAINS $term OR b.solution CONTAINS $term
     RETURN ${BUG_FIELDS} LIMIT 5`,
    { term: description.slice(0, 50), projectId }
  );
}
