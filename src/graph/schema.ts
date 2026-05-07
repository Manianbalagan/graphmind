import { runQuery } from './client.js';

const CONSTRAINTS = [
  // Note: File uniqueness is (path, projectId) — enforced by MERGE at app level.
  // A single-property path constraint would collide across projects on Community Edition.
  'CREATE CONSTRAINT session_id IF NOT EXISTS FOR (s:Session) REQUIRE s.id IS UNIQUE',
  'CREATE CONSTRAINT project_id IF NOT EXISTS FOR (p:Project) REQUIRE p.id IS UNIQUE',
  'CREATE CONSTRAINT user_id IF NOT EXISTS FOR (u:User) REQUIRE u.id IS UNIQUE',
  'CREATE CONSTRAINT bug_id IF NOT EXISTS FOR (b:Bug) REQUIRE b.id IS UNIQUE',
];

const INDEXES = [
  'CREATE INDEX action_timestamp IF NOT EXISTS FOR (a:Action) ON (a.timestamp)',
  'CREATE INDEX bug_status IF NOT EXISTS FOR (b:Bug) ON (b.status)',
  'CREATE INDEX file_path IF NOT EXISTS FOR (f:File) ON (f.path)',
  'CREATE INDEX file_project IF NOT EXISTS FOR (f:File) ON (f.projectId)',
  'CREATE INDEX session_project IF NOT EXISTS FOR (s:Session) ON (s.projectId)',
  'CREATE INDEX symbol_project IF NOT EXISTS FOR (s:Symbol) ON (s.projectId)',
];

const VECTOR_INDEXES = [
  `CREATE VECTOR INDEX file_embeddings IF NOT EXISTS
   FOR (f:File) ON (f.embedding)
   OPTIONS { indexConfig: { \`vector.dimensions\`: 384, \`vector.similarity_function\`: 'cosine' } }`,
  `CREATE VECTOR INDEX symbol_embeddings IF NOT EXISTS
   FOR (s:Symbol) ON (s.embedding)
   OPTIONS { indexConfig: { \`vector.dimensions\`: 384, \`vector.similarity_function\`: 'cosine' } }`,
];

export async function initSchema(): Promise<void> {
  // Drop old single-property file constraint if it exists (migration)
  try {
    await runQuery('DROP CONSTRAINT file_path IF EXISTS');
  } catch { /* ignore */ }

  for (const cypher of [...CONSTRAINTS, ...INDEXES, ...VECTOR_INDEXES]) {
    try {
      await runQuery(cypher);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('already exists') && !msg.includes('EquivalentSchemaRuleAlreadyExists')) {
        throw err;
      }
    }
  }
}

export async function getSchemaStats(): Promise<{
  nodes: Record<string, number>;
  relationships: Record<string, number>;
}> {
  const nodeCounts = await runQuery<{ label: string; count: number }>(
    `MATCH (n) RETURN labels(n)[0] AS label, count(*) AS count`
  );
  const relCounts = await runQuery<{ type: string; count: number }>(
    `MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS count`
  );
  return {
    nodes: Object.fromEntries(nodeCounts.filter((r) => r.label).map((r) => [r.label, Number(r.count)])),
    relationships: Object.fromEntries(relCounts.map((r) => [r.type, Number(r.count)])),
  };
}
