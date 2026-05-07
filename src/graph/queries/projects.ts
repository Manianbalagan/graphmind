import { runQuery } from '../client.js';

export interface ProjectNode {
  id: string;
  name: string;
  root: string;
  createdAt: number;
}

/** Upsert the Project node so the graph always carries the human-readable name. */
export async function upsertProject(project: ProjectNode): Promise<void> {
  await runQuery(
    `MERGE (p:Project {id: $id})
     SET p.name      = $name,
         p.root      = $root,
         p.updatedAt = timestamp(),
         p.createdAt = coalesce(p.createdAt, $createdAt)`,
    project as unknown as Record<string, unknown>
  );
}

/** Attach a File node to its Project node. */
export async function linkFileToProject(filePath: string, projectId: string): Promise<void> {
  await runQuery(
    `MATCH (p:Project {id: $projectId})
     MATCH (f:File {path: $filePath, projectId: $projectId})
     MERGE (p)-[:CONTAINS_FILE]->(f)`,
    { projectId, filePath }
  );
}

/** Return all known projects. */
export async function listProjects(): Promise<ProjectNode[]> {
  return runQuery<ProjectNode>(
    `MATCH (p:Project) RETURN p.id AS id, p.name AS name, p.root AS root, p.createdAt AS createdAt
     ORDER BY p.name`
  );
}

/** Get a single project by ID. */
export async function getProject(projectId: string): Promise<ProjectNode | null> {
  const rows = await runQuery<ProjectNode>(
    `MATCH (p:Project {id: $projectId})
     RETURN p.id AS id, p.name AS name, p.root AS root, p.createdAt AS createdAt`,
    { projectId }
  );
  return rows[0] ?? null;
}
