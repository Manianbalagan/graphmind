import { Router } from 'express';
import { runQuery } from '../../graph/client.js';

const router = Router();

/**
 * GET /api/graph?projectId=&summary=1
 * summary=1  → File + Project + Session nodes only  (default — low memory)
 * summary=0  → all nodes, Symbols capped by degree
 */
router.get('/', async (req, res) => {
  const projectId = req.query.projectId as string | undefined;
  const summary   = req.query.summary !== '0';   // default on

  try {
    let nodeRows: { id: string; labels: string[]; props: Record<string, unknown> }[];
    let edgeRows: { id: string; from: string; to: string; type: string }[];

    if (summary) {
      nodeRows = await runQuery(
        `MATCH (n)
         WHERE NOT n:Action AND NOT n:Symbol AND NOT n:Convention
           AND ($projectId IS NULL OR n.projectId = $projectId OR n:Project)
         RETURN elementId(n) AS id, labels(n) AS labels, properties(n) AS props
         LIMIT 300`,
        { projectId: projectId ?? null }
      );
      edgeRows = await runQuery(
        `MATCH (a)-[r]->(b)
         WHERE NOT a:Action AND NOT b:Action
           AND NOT a:Symbol AND NOT b:Symbol
           AND ($projectId IS NULL OR (a.projectId = $projectId AND b.projectId = $projectId))
         RETURN elementId(r) AS id, elementId(a) AS from, elementId(b) AS to, type(r) AS type
         LIMIT 600`,
        { projectId: projectId ?? null }
      );
    } else {
      // Full: all non-Symbol nodes + top-degree Symbols
      nodeRows = await runQuery(
        `MATCH (n)
         WHERE NOT n:Action AND NOT n:Symbol
           AND ($projectId IS NULL OR n.projectId = $projectId OR n:Project)
         RETURN elementId(n) AS id, labels(n) AS labels, properties(n) AS props
         LIMIT 200
         UNION
         MATCH (n:Symbol)
         WHERE $projectId IS NULL OR n.projectId = $projectId
         WITH n, size([(n)-[]-() | 1]) AS deg
         ORDER BY deg DESC LIMIT 150
         RETURN elementId(n) AS id, labels(n) AS labels, properties(n) AS props`,
        { projectId: projectId ?? null }
      );
      edgeRows = await runQuery(
        `MATCH (a)-[r]->(b)
         WHERE NOT a:Action AND NOT b:Action
           AND ($projectId IS NULL OR (a.projectId = $projectId AND b.projectId = $projectId))
         RETURN elementId(r) AS id, elementId(a) AS from, elementId(b) AS to, type(r) AS type
         LIMIT 800`,
        { projectId: projectId ?? null }
      );
    }

    const nodes = nodeRows.map((r) => ({
      id:    r.id,
      label: (r.labels as string[])[0] ?? 'Node',
      data:  { ...(r.props as Record<string, unknown>), embedding: undefined },
    }));

    res.json({ nodes, edges: edgeRows });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

/** GET /api/graph/expand/:nodeId — neighbours of a single node */
router.get('/expand/:nodeId', async (req, res) => {
  const { nodeId } = req.params;
  try {
    const nodeRows = await runQuery<{ id: string; labels: string[]; props: Record<string, unknown> }>(
      `MATCH (center) WHERE elementId(center) = $nodeId
       MATCH (center)-[r]-(nb)
       WHERE NOT nb:Action
       RETURN elementId(nb) AS id, labels(nb) AS labels, properties(nb) AS props
       LIMIT 80`,
      { nodeId }
    );
    const edgeRows = await runQuery<{ id: string; from: string; to: string; type: string }>(
      `MATCH (center) WHERE elementId(center) = $nodeId
       MATCH (center)-[r]-(nb)
       WHERE NOT nb:Action
       RETURN elementId(r) AS id,
              elementId(startNode(r)) AS from,
              elementId(endNode(r))   AS to,
              type(r) AS type
       LIMIT 80`,
      { nodeId }
    );
    const nodes = nodeRows.map((r) => ({
      id:    r.id,
      label: (r.labels as string[])[0] ?? 'Node',
      data:  { ...(r.props as Record<string, unknown>), embedding: undefined },
    }));
    res.json({ nodes, edges: edgeRows });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

/** GET /api/graph/projects — all projects found across ALL node types */
router.get('/projects', async (_req, res) => {
  try {
    const rows = await runQuery<{
      projectId: string; name: string; root: string | null;
      fileCount: number; sessionCount: number;
    }>(
      `MATCH (n) WHERE n.projectId IS NOT NULL AND NOT n:Action
       WITH DISTINCT n.projectId AS projectId
       OPTIONAL MATCH (p:Project {id: projectId})
       OPTIONAL MATCH (f:File    {projectId: projectId})
       OPTIONAL MATCH (s:Session {projectId: projectId})
       RETURN projectId,
              coalesce(p.name, projectId) AS name,
              p.root AS root,
              count(DISTINCT f) AS fileCount,
              count(DISTINCT s) AS sessionCount
       ORDER BY fileCount DESC`
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

/** GET /api/graph/users?projectId= — distinct users (optionally scoped to a project) */
router.get('/users', async (req, res) => {
  const projectId = req.query.projectId as string | undefined;
  try {
    const rows = await runQuery<{ userId: string }>(
      `MATCH (n) WHERE n.userId IS NOT NULL AND NOT n:Action
         AND ($projectId IS NULL OR n.projectId = $projectId)
       RETURN DISTINCT n.userId AS userId ORDER BY userId`,
      { projectId: projectId ?? null }
    );
    res.json(rows.map((r) => r.userId));
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export default router;
