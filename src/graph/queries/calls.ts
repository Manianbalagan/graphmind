import { runQuery } from '../client.js';

export interface CallEdge {
  callerFile: string;
  callee: string;
}

/** Store CALLS relationships: File -[:CALLS]-> Symbol(name) within same project */
export async function storeCallRefs(
  filePath: string,
  callees: string[],
  projectId: string
): Promise<void> {
  if (!callees.length) return;
  // Remove stale CALLS edges from this file, then re-add
  await runQuery(
    `MATCH (f:File {path: $filePath, projectId: $projectId})-[r:CALLS]->() DELETE r`,
    { filePath, projectId }
  );
  await runQuery(
    `MATCH (f:File {path: $filePath, projectId: $projectId})
     UNWIND $callees AS callee
     MATCH (s:Symbol {name: callee, projectId: $projectId})
     MERGE (f)-[:CALLS]->(s)`,
    { filePath, projectId, callees }
  );
}

/** Get all symbols called by a given file */
export async function getCallees(filePath: string, projectId: string): Promise<string[]> {
  const rows = await runQuery<{ name: string }>(
    `MATCH (f:File {path: $filePath, projectId: $projectId})-[:CALLS]->(s:Symbol)
     RETURN s.name AS name ORDER BY s.name`,
    { filePath, projectId }
  );
  return rows.map((r) => r.name);
}

/** Get all files that call a given symbol name */
export async function getCallers(symbolName: string, projectId: string): Promise<string[]> {
  const rows = await runQuery<{ path: string }>(
    `MATCH (f:File {projectId: $projectId})-[:CALLS]->(s:Symbol {name: $symbolName, projectId: $projectId})
     RETURN f.path AS path ORDER BY f.path`,
    { symbolName, projectId }
  );
  return rows.map((r) => r.path);
}

/** Full call chain: who calls symbolName, and who calls those callers (up to maxDepth) */
export async function getCallChain(
  symbolName: string,
  projectId: string,
  maxDepth = 4
): Promise<Array<{ file: string; depth: number }>> {
  const rows = await runQuery<{ file: string; depth: number }>(
    `MATCH p=(f:File {projectId: $projectId})-[:CALLS*1..${maxDepth}]->(s:Symbol {name: $symbolName, projectId: $projectId})
     RETURN f.path AS file, length(p) AS depth
     ORDER BY depth, file`,
    { symbolName, projectId }
  );
  return rows;
}
