import { searchFiles, searchSymbols } from '../embeddings/semantic-search.js';
import { getBlastRadius } from '../graph/queries/files.js';
import { loadProjectContext } from '../graph/project-context.js';

export async function runSearch(query: string, { limit = 8 } = {}): Promise<void> {
  const { projectId } = loadProjectContext();
  console.log(`Searching: "${query}" (project: ${projectId})\n`);

  const [files, symbols] = await Promise.all([
    searchFiles(query, limit, projectId),
    searchSymbols(query, limit, projectId),
  ]);

  if (files.length) {
    console.log('Files:');
    for (const f of files) {
      console.log(`  [${String((f.score * 100).toFixed(0)).padStart(3)}%] ${f.path}`);
      if (f.description) console.log(`         ${f.description.slice(0, 80)}`);
    }
  } else {
    console.log('No matching files.');
  }

  if (symbols.length) {
    console.log('\nSymbols:');
    for (const s of symbols) {
      console.log(`  [${String((s.score * 100).toFixed(0)).padStart(3)}%] ${s.type} ${s.name} in ${s.filePath}`);
    }
  }
}

export async function runBlastRadius(filePath: string): Promise<void> {
  const { projectId } = loadProjectContext();
  console.log(`Blast radius for: ${filePath} (project: ${projectId})\n`);
  const deps = await getBlastRadius(filePath, projectId);
  if (!deps.length) { console.log('No dependents found.'); return; }
  console.log(`${deps.length} file(s) depend on this:`);
  deps.forEach((d) => console.log(`  • ${d}`));
}
