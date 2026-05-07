/**
 * In-memory community detection using Label Propagation.
 * Runs on the File+Symbol graph loaded from Neo4j.
 * No Neo4j GDS plugin required.
 */
import { runQuery } from '../graph/client.js';

export interface CommunityNode {
  id: string;         // elementId from Neo4j
  path: string;
  label: string;
  tokenCount: number;
  community: string;  // community label assigned by LP
}

export interface Community {
  id: string;
  name: string;       // derived from most common path prefix
  files: CommunityNode[];
  symbolCount: number;
  totalTokens: number;
  topSymbols: string[];
}

export interface GodNode {
  path: string;
  totalDegree: number;
  inDegree: number;
  outDegree: number;
  description: string;
}

// ── Graph load ────────────────────────────────────────────────────────────────

async function loadGraph(projectId: string): Promise<{
  nodes: Map<string, { id: string; path: string; tokenCount: number; description: string }>;
  adj: Map<string, Set<string>>;
}> {
  const fileRows = await runQuery<{ id: string; path: string; tokenCount: number; description: string }>(
    `MATCH (f:File {projectId: $projectId})
     RETURN elementId(f) AS id, f.path AS path,
            coalesce(f.tokenCount, 0) AS tokenCount,
            coalesce(f.description, '') AS description`,
    { projectId }
  );

  const edgeRows = await runQuery<{ from: string; to: string }>(
    `MATCH (a:File {projectId: $projectId})-[:IMPORTS|RELATED_TO]->(b:File {projectId: $projectId})
     RETURN elementId(a) AS from, elementId(b) AS to`,
    { projectId }
  );

  const nodes = new Map(fileRows.map((r) => [r.id, r]));

  // Build undirected adjacency list
  const adj = new Map<string, Set<string>>();
  for (const { id } of fileRows) adj.set(id, new Set());
  for (const { from, to } of edgeRows) {
    adj.get(from)?.add(to);
    adj.get(to)?.add(from);   // undirected for community detection
  }

  return { nodes, adj };
}

// ── Label Propagation ─────────────────────────────────────────────────────────

function labelPropagation(
  nodes: Map<string, unknown>,
  adj: Map<string, Set<string>>,
  maxIter = 30
): Map<string, string> {
  const labels = new Map<string, string>();
  const ids = [...nodes.keys()];

  // Init: each node is its own community
  for (const id of ids) labels.set(id, id);

  // Deterministic pseudo-random shuffle using a fixed seed (LCG)
  function seededShuffle<T>(arr: T[], seed: number): T[] {
    const out = [...arr];
    let s = seed;
    for (let i = out.length - 1; i > 0; i--) {
      s = (s * 1664525 + 1013904223) & 0xffffffff;
      const j = Math.abs(s) % (i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;
    const shuffled = seededShuffle(ids, iter * 31337);

    for (const id of shuffled) {
      const neighbors = adj.get(id) ?? new Set<string>();
      if (!neighbors.size) continue;

      // Count neighbor labels
      const freq = new Map<string, number>();
      for (const nb of neighbors) {
        const lbl = labels.get(nb) ?? nb;
        freq.set(lbl, (freq.get(lbl) ?? 0) + 1);
      }

      // Pick most frequent (ties broken by label sort)
      let best = labels.get(id)!;
      let bestCount = 0;
      for (const [lbl, count] of freq) {
        if (count > bestCount || (count === bestCount && lbl < best)) {
          best = lbl; bestCount = count;
        }
      }

      if (best !== labels.get(id)) { labels.set(id, best); changed = true; }
    }

    if (!changed) break;
  }

  return labels;
}

// ── Community naming ──────────────────────────────────────────────────────────

function communityName(files: CommunityNode[]): string {
  if (!files.length) return 'Unknown';
  const paths = files.map((f) => f.path);

  // Count frequency of each path segment at each depth
  function mostCommonSegments(depth: number): string | null {
    const freq = new Map<string, number>();
    for (const p of paths) {
      const parts = p.split('/');
      if (parts.length > depth) {
        const prefix = parts.slice(0, depth + 1).join('/');
        freq.set(prefix, (freq.get(prefix) ?? 0) + 1);
      }
    }
    if (!freq.size) return null;
    const sorted = [...freq.entries()].sort((a, b) => b[1] - a[1]);
    const [topPrefix, topCount] = sorted[0];
    // Use this depth if >50% of files share this prefix
    if (topCount / paths.length > 0.5) return topPrefix;
    return null;
  }

  // Try progressively deeper prefixes (e.g., src/handlers before src)
  for (let depth = 2; depth >= 1; depth--) {
    const name = mostCommonSegments(depth);
    if (name) return name;
  }

  // Final fallback: most common top-level dir
  const tops = paths.map((p) => p.split('/')[0]);
  const freq = new Map<string, number>();
  for (const t of tops) freq.set(t, (freq.get(t) ?? 0) + 1);
  const sorted = [...freq.entries()].sort((a, b) => b[1] - a[1]);
  return sorted[0]?.[0] ?? 'root';
}

// ── Symbol lookup per community ───────────────────────────────────────────────

async function getTopSymbols(filePaths: string[], projectId: string): Promise<string[]> {
  if (!filePaths.length) return [];
  const rows = await runQuery<{ name: string; type: string }>(
    `MATCH (s:Symbol {projectId: $projectId})
     WHERE s.filePath IN $filePaths
     RETURN s.name AS name, s.type AS type
     ORDER BY s.type, s.name LIMIT 8`,
    { projectId, filePaths }
  );
  return rows.map((r) => `${r.type} ${r.name}`);
}

// ── God nodes ─────────────────────────────────────────────────────────────────

export async function detectGodNodes(projectId: string, limit = 10): Promise<GodNode[]> {
  const rows = await runQuery<{
    path: string; description: string; inDegree: number; outDegree: number;
  }>(
    `MATCH (f:File {projectId: $projectId})
     OPTIONAL MATCH (f)<-[:IMPORTS]-(in:File {projectId: $projectId})
     OPTIONAL MATCH (f)-[:IMPORTS]->(out:File {projectId: $projectId})
     WITH f, count(DISTINCT in) AS inDegree, count(DISTINCT out) AS outDegree
     RETURN f.path AS path, coalesce(f.description,'') AS description,
            inDegree, outDegree
     ORDER BY (inDegree + outDegree) DESC LIMIT toInteger($limit)`,
    { projectId, limit }
  );
  return rows.map((r) => ({
    path: r.path,
    description: r.description,
    inDegree: Number(r.inDegree),
    outDegree: Number(r.outDegree),
    totalDegree: Number(r.inDegree) + Number(r.outDegree),
  }));
}

// ── Surprising connections ────────────────────────────────────────────────────

export async function detectSurprisingConnections(projectId: string, limit = 8): Promise<
  Array<{ pathA: string; pathB: string; confidence: number }>
> {
  const rows = await runQuery<{ pathA: string; pathB: string; confidence: number }>(
    `MATCH (a:File {projectId: $projectId})-[r:RELATED_TO]->(b:File {projectId: $projectId})
     WHERE r.confidence > 0.75
       AND NOT (a)-[:IMPORTS]->(b)
       AND NOT (b)-[:IMPORTS]->(a)
     RETURN a.path AS pathA, b.path AS pathB, r.confidence AS confidence
     ORDER BY r.confidence DESC LIMIT toInteger($limit)`,
    { projectId, limit }
  );
  return rows.map((r) => ({ ...r, confidence: Number(r.confidence) }));
}

// ── Main detect ───────────────────────────────────────────────────────────────

export async function detectCommunities(projectId: string): Promise<Community[]> {
  const { nodes, adj } = await loadGraph(projectId);
  if (!nodes.size) return [];

  const labels = labelPropagation(nodes, adj);

  // Group by community label
  const groups = new Map<string, CommunityNode[]>();
  for (const [id, node] of nodes) {
    const community = labels.get(id) ?? id;
    if (!groups.has(community)) groups.set(community, []);
    groups.get(community)!.push({
      id,
      path: node.path,
      label: 'File',
      tokenCount: node.tokenCount,
      community,
    });
  }

  // Build Community objects
  const communities: Community[] = [];
  for (const [cid, files] of groups) {
    // Skip singleton communities (isolated files)
    if (files.length < 2) continue;
    const filePaths = files.map((f) => f.path);
    const topSymbols = await getTopSymbols(filePaths, projectId);

    // Get symbol count
    const symRow = await runQuery<{ count: number }>(
      `MATCH (s:Symbol {projectId: $projectId}) WHERE s.filePath IN $filePaths RETURN count(s) AS count`,
      { projectId, filePaths }
    );

    communities.push({
      id: cid,
      name: communityName(files),
      files: files.sort((a, b) => a.path.localeCompare(b.path)),
      symbolCount: Number(symRow[0]?.count ?? 0),
      totalTokens: files.reduce((s, f) => s + f.tokenCount, 0),
      topSymbols,
    });
  }

  return communities.sort((a, b) => b.files.length - a.files.length);
}
