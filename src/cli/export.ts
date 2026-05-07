import { runQuery } from '../graph/client.js';
import { loadProjectContext } from '../graph/project-context.js';
import { writeFileSync } from 'fs';

export async function runExport(format: 'json' | 'csv' = 'json', outPath?: string): Promise<void> {
  const { projectId } = loadProjectContext();

  const nodes = await runQuery<{ id: string; labels: string[]; props: Record<string, unknown> }>(
    `MATCH (n {projectId: $projectId}) RETURN elementId(n) AS id, labels(n) AS labels, properties(n) AS props`,
    { projectId }
  );
  const edges = await runQuery<{ id: string; from: string; to: string; type: string }>(
    `MATCH (a {projectId: $projectId})-[r]->(b {projectId: $projectId})
     RETURN elementId(r) AS id, elementId(a) AS from, elementId(b) AS to, type(r) AS type`,
    { projectId }
  );

  const cleanNodes = nodes.map((n) => ({
    id: n.id,
    label: (n.labels as string[])[0],
    ...(n.props as Record<string, unknown>),
    embedding: undefined,
  }));

  if (format === 'json') {
    const filePath = outPath ?? `graphmind-export-${projectId}-${Date.now()}.json`;
    writeFileSync(filePath, JSON.stringify({ projectId, nodes: cleanNodes, edges }, null, 2));
    console.log(`Exported ${cleanNodes.length} nodes and ${edges.length} edges to ${filePath}`);
  } else {
    const nodeFile = outPath ?? `graphmind-nodes-${projectId}-${Date.now()}.csv`;
    const headers  = ['id', 'label', 'path', 'name', 'type', 'tokenCount', 'language'];
    const rows     = cleanNodes.map((n) => headers.map((h) => JSON.stringify((n as Record<string, unknown>)[h] ?? '')).join(','));
    writeFileSync(nodeFile, [headers.join(','), ...rows].join('\n'));

    const edgeFile = nodeFile.replace('nodes', 'edges');
    writeFileSync(edgeFile, ['from,to,type', ...edges.map((e) => `${e.from},${e.to},${e.type}`)].join('\n'));
    console.log(`Exported to ${nodeFile} and ${edgeFile}`);
  }
}
