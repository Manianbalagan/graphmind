import { getSchemaStats } from '../graph/schema.js';
import { getRecentSessions } from '../graph/queries/sessions.js';
import { getOpenBugs } from '../graph/queries/bugs.js';
import { verifyConnectivity } from '../graph/client.js';
import { loadProjectContext } from '../graph/project-context.js';
import { getProject, listProjects } from '../graph/queries/projects.js';

export async function runStatus(): Promise<void> {
  try {
    await verifyConnectivity();
    console.log('Neo4j connection: OK\n');
  } catch (err) {
    console.error('Neo4j connection FAILED:', err);
    process.exit(1);
  }

  const { projectId, projectName, userId } = loadProjectContext();
  // Prefer the name stored in the graph (source of truth) over the local config
  const graphProject = await getProject(projectId);
  const displayName  = graphProject?.name ?? projectName;

  console.log(`Project    : ${displayName}`);
  console.log(`Project ID : ${projectId}`);
  console.log(`User ID    : ${userId}\n`);

  const allProjects = await listProjects();
  if (allProjects.length > 1) {
    console.log(`All projects in graph (${allProjects.length}):`);
    for (const p of allProjects) {
      const marker = p.id === projectId ? ' ◀ current' : '';
      console.log(`  ${p.name.padEnd(20)} ${p.id}${marker}`);
    }
    console.log('');
  }

  const stats = await getSchemaStats();
  console.log('Graph nodes (all projects):');
  for (const [label, count] of Object.entries(stats.nodes)) {
    console.log(`  ${label.padEnd(15)} ${count}`);
  }

  console.log('\nRelationships:');
  for (const [type, count] of Object.entries(stats.relationships)) {
    console.log(`  ${type.padEnd(20)} ${count}`);
  }

  const sessions = await getRecentSessions(projectId, undefined, 5);
  if (sessions.length) {
    const totalTokens = sessions.reduce((s, r) => s + (r.totalTokens ?? 0), 0);
    console.log(`\nThis project — recent sessions: ${sessions.length} (~${totalTokens.toLocaleString()} tokens)`);
  }

  const bugs = await getOpenBugs(projectId);
  if (bugs.length) console.log(`Open bugs: ${bugs.length}`);
}
