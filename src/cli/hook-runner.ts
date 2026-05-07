/**
 * Runs inside git hooks (post-commit, post-checkout, post-merge).
 * Silently re-indexes changed files and rebuilds the dependency graph.
 */
import { execSync } from 'child_process';
import { resolve, relative } from 'path';
import { loadProjectContext } from '../graph/project-context.js';
import { reindexFile } from './index-cmd.js';

const args = process.argv.slice(2);
const event = args[args.indexOf('--event') + 1] ?? 'post-commit';

async function getChangedFiles(projectRoot: string): Promise<string[]> {
  try {
    let raw = '';
    if (event === 'post-checkout') {
      // Files changed between previous HEAD and new HEAD
      raw = execSync('git diff --name-only HEAD@{1} HEAD 2>/dev/null || echo ""', { cwd: projectRoot }).toString();
    } else {
      // Files in the last commit
      raw = execSync('git diff-tree --no-commit-id -r --name-only HEAD 2>/dev/null || echo ""', { cwd: projectRoot }).toString();
    }
    return raw.split('\n').map((f) => f.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  try {
    const { projectId, projectRoot } = loadProjectContext();
    const changedFiles = await getChangedFiles(projectRoot);

    for (const file of changedFiles) {
      const absolutePath = resolve(projectRoot, file);
      await reindexFile(absolutePath, projectRoot, projectId).catch(() => { /* ignore single-file errors */ });
    }
  } catch {
    // Git hooks must never block commits — silently exit
    process.exit(0);
  }
}

main().then(() => process.exit(0)).catch(() => process.exit(0));
