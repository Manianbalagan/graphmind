import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { verifyConnectivity } from '../graph/client.js';
import { initSchema } from '../graph/schema.js';
import { upsertConvention, DEFAULT_CONVENTIONS } from '../graph/queries/conventions.js';
import { upsertProject } from '../graph/queries/projects.js';
import { deriveProjectId, deriveUserId, deriveProjectName, resetProjectContext } from '../graph/project-context.js';
import { runIndex } from './index-cmd.js';

interface Config {
  projectId: string;
  projectName: string;
  userId: string;
  neo4jUri: string;
  project: string;
  hookPaths: { pre: string; post: string };
  createdAt: number;
}

function getGraphMindRoot(): string {
  const metaUrl = import.meta.url;
  return resolve(dirname(fileURLToPath(metaUrl)), '..', '..');
}

export async function runInit({ skipIndex = false, embeddings = false, name }: { skipIndex?: boolean; embeddings?: boolean; name?: string } = {}): Promise<void> {
  const projectRoot = process.cwd();
  const stateDir = resolve(projectRoot, '.graphmind');

  console.log('GraphMind init\n');

  // 1. Verify Neo4j
  process.stdout.write('Connecting to Neo4j… ');
  try {
    await verifyConnectivity();
    console.log('OK');
  } catch (err) {
    console.error(`FAILED\n\nCould not connect to Neo4j: ${err}`);
    console.error('\nEnsure Neo4j is running and .env has NEO4J_URI / NEO4J_USER / NEO4J_PASSWORD');
    process.exit(1);
  }

  // 2. Schema
  process.stdout.write('Creating schema… ');
  await initSchema();
  console.log('OK');

  // 3. Generate stable IDs
  const projectId   = deriveProjectId(projectRoot);
  const projectName = name ?? deriveProjectName(projectRoot);
  const userId      = deriveUserId();
  console.log(`Project    : ${projectName}`);
  console.log(`Project ID : ${projectId}`);
  console.log(`User ID    : ${userId}`);

  // 4. Upsert the Project node in the graph
  await upsertProject({ id: projectId, name: projectName, root: projectRoot, createdAt: Date.now() });

  // 5. Seed default conventions for this project
  process.stdout.write('Seeding conventions… ');
  for (const c of DEFAULT_CONVENTIONS) {
    await upsertConvention({ ...c, projectId });
  }
  console.log('OK');

  // 5. Write config
  if (!existsSync(stateDir)) mkdirSync(stateDir, { recursive: true });

  const graphmindRoot = getGraphMindRoot();
  const config: Config = {
    projectId,
    projectName,
    userId,
    neo4jUri: process.env.NEO4J_URI ?? 'bolt://localhost:7687',
    project: projectRoot,
    hookPaths: {
      pre:  resolve(graphmindRoot, 'dist', 'src', 'hooks', 'pre-tool.js'),
      post: resolve(graphmindRoot, 'dist', 'src', 'hooks', 'post-tool.js'),
    },
    createdAt: Date.now(),
  };
  writeFileSync(resolve(stateDir, 'config.json'), JSON.stringify(config, null, 2));
  console.log('Wrote .graphmind/config.json');

  // Invalidate context cache so new config is picked up
  resetProjectContext();

  // 6. Register hooks
  registerHooks(projectRoot, config.hookPaths);

  // 7. Index
  if (!skipIndex) {
    console.log('');
    await runIndex(undefined, { embeddings, projectId });
  }

  console.log('\n✓ GraphMind initialized. Run `graphmind ui` to open the dashboard.\n');
}

function registerHooks(projectRoot: string, hookPaths: { pre: string; post: string }): void {
  const claudeDir    = resolve(projectRoot, '.claude');
  const settingsPath = resolve(claudeDir, 'settings.json');

  if (!existsSync(claudeDir)) mkdirSync(claudeDir, { recursive: true });

  let settings: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    try { settings = JSON.parse(readFileSync(settingsPath, 'utf-8')); } catch { settings = {}; }
  }

  const hooks = (settings.hooks as Record<string, unknown[]>) ?? {};
  const preList  = (hooks['PreToolUse']  as { matcher: string; hooks: unknown[] }[]) ?? [];
  const postList = (hooks['PostToolUse'] as { matcher: string; hooks: unknown[] }[]) ?? [];

  const alreadyPre  = preList.some((e)  => JSON.stringify(e).includes('graphmind'));
  const alreadyPost = postList.some((e) => JSON.stringify(e).includes('graphmind'));

  if (!alreadyPre)  preList.push( { matcher: '*', hooks: [{ type: 'command', command: `node "${hookPaths.pre}"` }] });
  if (!alreadyPost) postList.push({ matcher: '*', hooks: [{ type: 'command', command: `node "${hookPaths.post}"` }] });

  settings.hooks = { ...hooks, PreToolUse: preList, PostToolUse: postList };
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
  console.log('Registered hooks in .claude/settings.json');
}
