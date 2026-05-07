import { runQuery } from '../client.js';

export interface SessionNode {
  id: string;
  projectId: string;
  userId: string;
  startedAt: number;
  endedAt?: number;
  totalTokens: number;
  summary: string;
}

export interface ActionNode {
  id: string;
  type: 'read' | 'write' | 'bash' | 'search' | 'other';
  tool: string;
  input: string;
  output: string;
  timestamp: number;
  tokenEstimate: number;
}

export async function createSession(session: SessionNode): Promise<void> {
  await runQuery(
    `CREATE (s:Session {
       id: $id, projectId: $projectId, userId: $userId,
       startedAt: $startedAt, totalTokens: $totalTokens, summary: $summary
     })`,
    session as unknown as Record<string, unknown>
  );

  // Chain to the previous session within the same project
  await runQuery(
    `MATCH (prev:Session {projectId: $projectId})
     WHERE prev.id <> $id AND prev.startedAt < $startedAt
     WITH prev ORDER BY prev.startedAt DESC LIMIT 1
     MATCH (cur:Session {id: $id})
     MERGE (cur)-[:FOLLOWS]->(prev)`,
    { projectId: session.projectId, id: session.id, startedAt: session.startedAt }
  );
}

export async function endSession(id: string, endedAt: number, summary: string): Promise<void> {
  await runQuery(
    `MATCH (s:Session {id: $id}) SET s.endedAt = $endedAt, s.summary = $summary`,
    { id, endedAt, summary }
  );
}

export async function addTokensToSession(id: string, tokens: number): Promise<void> {
  await runQuery(
    `MATCH (s:Session {id: $id}) SET s.totalTokens = s.totalTokens + $tokens`,
    { id, tokens }
  );
}

export async function logAction(
  sessionId: string,
  action: ActionNode,
  filePaths: string[] = []
): Promise<void> {
  await runQuery(
    `MATCH (s:Session {id: $sessionId})
     CREATE (a:Action {
       id: $id, type: $type, tool: $tool,
       input: $input, output: $output,
       timestamp: $timestamp, tokenEstimate: $tokenEstimate
     })
     CREATE (s)-[:CONTAINS]->(a)`,
    { sessionId, ...action }
  );

  if (filePaths.length > 0) {
    // Fetch the session's projectId so we can scope the File MERGE
    const rows = await runQuery<{ projectId: string }>(
      `MATCH (s:Session {id: $sessionId}) RETURN s.projectId AS projectId`,
      { sessionId }
    );
    const projectId = rows[0]?.projectId ?? 'unknown';

    await runQuery(
      `MATCH (a:Action {id: $actionId})
       UNWIND $filePaths AS path
       MERGE (f:File {path: path, projectId: $projectId})
       CREATE (a)-[:ACCESSED]->(f)`,
      { actionId: action.id, filePaths, projectId }
    );
  }
}

const SESSION_FIELDS = `s.id AS id, s.projectId AS projectId, s.userId AS userId,
            s.startedAt AS startedAt, coalesce(s.endedAt, 0) AS endedAt,
            coalesce(s.totalTokens, 0) AS totalTokens, coalesce(s.summary,'') AS summary`;

const ACTION_FIELDS = `a.id AS id, a.type AS type, a.tool AS tool,
            a.input AS input, a.output AS output,
            a.timestamp AS timestamp, coalesce(a.tokenEstimate,0) AS tokenEstimate`;

export async function getRecentSessions(
  projectId?: string,
  userId?: string,
  limit = 30
): Promise<SessionNode[]> {
  const where: string[] = [];
  if (projectId) where.push('s.projectId = $projectId');
  if (userId)    where.push('s.userId    = $userId');
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return runQuery<SessionNode>(
    `MATCH (s:Session) ${clause}
     RETURN ${SESSION_FIELDS} ORDER BY s.startedAt DESC LIMIT toInteger($limit)`,
    { projectId: projectId ?? null, userId: userId ?? null, limit }
  );
}

export async function getSessionActions(
  sessionId: string,
  projectId?: string
): Promise<ActionNode[]> {
  const scopeClause = projectId
    ? `MATCH (s:Session {id: $sessionId, projectId: $projectId})-[:CONTAINS]->(a:Action)`
    : `MATCH (s:Session {id: $sessionId})-[:CONTAINS]->(a:Action)`;
  return runQuery<ActionNode>(
    `${scopeClause}
     RETURN ${ACTION_FIELDS} ORDER BY a.timestamp ASC`,
    { sessionId, projectId: projectId ?? null }
  );
}

export async function getSession(id: string): Promise<SessionNode | null> {
  const rows = await runQuery<SessionNode>(
    `MATCH (s:Session {id: $id}) RETURN ${SESSION_FIELDS}`,
    { id }
  );
  return rows.length ? rows[0] : null;
}
