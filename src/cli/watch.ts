import chokidar from 'chokidar';
import { resolve, relative, extname } from 'path';
import { loadProjectContext } from '../graph/project-context.js';
import { reindexFile } from './index-cmd.js';
import { deleteFile } from '../graph/queries/files.js';
import { deleteSymbolsForFile } from '../graph/queries/symbols.js';

const IGNORE_DIRS = /node_modules|\.git|dist|build|\.next|\.graphmind|graphmind-out|coverage/;

const DEBOUNCE_MS = 600;
const pending = new Map<string, ReturnType<typeof setTimeout>>();

function debounce(key: string, fn: () => void): void {
  const existing = pending.get(key);
  if (existing) clearTimeout(existing);
  pending.set(key, setTimeout(() => { pending.delete(key); fn(); }, DEBOUNCE_MS));
}

export async function runWatch(targetPath?: string): Promise<void> {
  const { projectId, projectRoot } = loadProjectContext();
  const watchDir = targetPath ? resolve(projectRoot, targetPath) : projectRoot;

  console.log(`Watching ${watchDir} (project: ${projectId})`);
  console.log('Press Ctrl+C to stop.\n');

  const watcher = chokidar.watch(watchDir, {
    ignored: IGNORE_DIRS,
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
  });

  watcher.on('add', (filePath) => {
    debounce(filePath, async () => {
      try {
        await reindexFile(filePath, projectRoot, projectId);
        const rel = relative(projectRoot, filePath).replace(/\\/g, '/');
        console.log(`[+] ${rel}`);
      } catch { /* ignore */ }
    });
  });

  watcher.on('change', (filePath) => {
    debounce(filePath, async () => {
      try {
        await reindexFile(filePath, projectRoot, projectId);
        const rel = relative(projectRoot, filePath).replace(/\\/g, '/');
        console.log(`[~] ${rel}`);
      } catch { /* ignore */ }
    });
  });

  watcher.on('unlink', async (filePath) => {
    try {
      const rel = relative(projectRoot, filePath).replace(/\\/g, '/');
      await deleteFile(rel, projectId);
      await deleteSymbolsForFile(rel, projectId);
      console.log(`[-] ${rel}`);
    } catch { /* ignore */ }
  });

  watcher.on('error', (err) => console.error('Watch error:', err));

  // Keep alive
  await new Promise(() => { /* intentionally never resolves */ });
}
