import { resolve, relative } from 'path';
import { indexDirectory, indexFile } from '../indexer/file-indexer.js';
import { extractAndStoreSymbolsTS, traceAndStoreDepsTS } from '../indexer/tree-sitter-extractor.js';
import { indexFileEmbedding } from '../embeddings/semantic-search.js';
import { getAllFiles } from '../graph/queries/files.js';
import { loadProjectContext } from '../graph/project-context.js';
import { upsertProject } from '../graph/queries/projects.js';

export async function runIndex(
  targetPath?: string,
  { embeddings = false, projectId: forcedProjectId }: { embeddings?: boolean; projectId?: string } = {}
): Promise<void> {
  const projectRoot = process.cwd();
  const dir         = targetPath ? resolve(projectRoot, targetPath) : projectRoot;
  const ctx         = loadProjectContext();
  const projectId   = forcedProjectId ?? ctx.projectId;
  const projectName = ctx.projectName;

  // Keep the Project node in sync every time we index
  await upsertProject({ id: projectId, name: projectName, root: projectRoot, createdAt: Date.now() });

  console.log(`Indexing ${dir} (project: ${projectName})…`);
  let count = 0;
  await indexDirectory(dir, projectRoot, projectId, () => {
    count++;
    if (count % 25 === 0) process.stdout.write(`  ${count} files indexed\r`);
  });

  console.log(`\n  Indexed ${count} files. Extracting symbols (tree-sitter)…`);
  const files = await getAllFiles(projectId);
  let i = 0;
  for (const file of files) {
    const absolutePath = resolve(projectRoot, file.path);
    const relPath      = relative(projectRoot, absolutePath).replace(/\\/g, '/');
    await extractAndStoreSymbolsTS(absolutePath, relPath, projectId);
    await traceAndStoreDepsTS(absolutePath, relPath, projectRoot, projectId);
    if (++i % 20 === 0) process.stdout.write(`  ${i}/${files.length} files processed\r`);
  }

  console.log(`\n  Symbols + dependencies done.`);

  if (embeddings) {
    console.log('  Generating embeddings…');
    let e = 0;
    for (const file of files) {
      await indexFileEmbedding(file.path, projectRoot, projectId);
      if (++e % 10 === 0) process.stdout.write(`  ${e}/${files.length} embeddings\r`);
    }
    console.log(`\n  Embeddings done.`);
  }

  console.log('Done.');
}

/** Index a single file and re-extract symbols (used by watch mode) */
export async function reindexFile(absolutePath: string, projectRoot: string, projectId: string): Promise<void> {
  await indexFile(absolutePath, projectRoot, projectId);
  const relPath = relative(projectRoot, absolutePath).replace(/\\/g, '/');
  await extractAndStoreSymbolsTS(absolutePath, relPath, projectId);
  await traceAndStoreDepsTS(absolutePath, relPath, projectRoot, projectId);
}
