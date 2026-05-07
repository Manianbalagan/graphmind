import { runQuery } from '../graph/client.js';
import { loadProjectContext } from '../graph/project-context.js';
import { existsSync } from 'fs';
import { resolve } from 'path';

export async function runClean(): Promise<void> {
  const { projectId, projectRoot } = loadProjectContext();
  const files = await runQuery<{ path: string }>(
    `MATCH (f:File {projectId: $projectId}) RETURN f.path AS path`,
    { projectId }
  );

  let removed = 0;
  for (const { path } of files) {
    if (!existsSync(resolve(projectRoot, path))) {
      await runQuery(`MATCH (f:File {path: $path, projectId: $projectId}) DETACH DELETE f`, { path, projectId });
      console.log(`  Removed orphan: ${path}`);
      removed++;
    }
  }

  const orphans = await runQuery<{ count: number }>(
    `MATCH (s:Symbol {projectId: $projectId}) WHERE NOT (s)<-[:DEFINES]-() RETURN count(s) AS count`,
    { projectId }
  );
  const symCount = Number(orphans[0]?.count ?? 0);
  if (symCount > 0) {
    await runQuery(
      `MATCH (s:Symbol {projectId: $projectId}) WHERE NOT (s)<-[:DEFINES]-() DETACH DELETE s`,
      { projectId }
    );
    console.log(`  Removed ${symCount} orphan Symbol nodes.`);
  }

  console.log(`\nClean done. ${removed} orphan files removed.`);
}
