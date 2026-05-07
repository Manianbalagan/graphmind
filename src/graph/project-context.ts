import { readFileSync, existsSync, readdirSync } from 'fs';
import { resolve, join, basename } from 'path';
import { createHash } from 'crypto';
import { userInfo } from 'os';

export interface ProjectContext {
  projectId: string;
  projectName: string;
  userId: string;
  projectRoot: string;
}

interface GraphMindConfig {
  projectId: string;
  projectName?: string;
  userId?: string;
  project: string;
  neo4jUri: string;
}

let _cached: ProjectContext | null = null;

/** Search upward from `start` for a .graphmind/config.json (max 6 levels) */
function findConfigUp(start: string): string | null {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    const p = resolve(dir, '.graphmind', 'config.json');
    if (existsSync(p)) return p;
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** Search one level of subdirectories for a .graphmind/config.json */
function findConfigDown(start: string): string | null {
  try {
    for (const entry of readdirSync(start, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const p = join(start, entry.name, '.graphmind', 'config.json');
      if (existsSync(p)) return p;
    }
  } catch { /* ignore permission errors */ }
  return null;
}

function loadConfig(configPath: string, fallbackRoot: string): ProjectContext {
  const cfg = JSON.parse(readFileSync(configPath, 'utf-8')) as GraphMindConfig;
  const projectRoot = cfg.project ?? fallbackRoot;
  return {
    projectId: cfg.projectId,
    projectName: cfg.projectName ?? deriveProjectName(projectRoot),
    userId: cfg.userId ?? deriveUserId(),
    projectRoot,
  };
}

/** Load projectId + userId from .graphmind/config.json.
 *  Search order: explicit root → up the tree → one level down (sub-projects). */
export function loadProjectContext(root?: string): ProjectContext {
  if (_cached) return _cached;

  const projectRoot = root ?? process.cwd();

  // 1. Walk up from cwd
  const upPath = findConfigUp(projectRoot);
  if (upPath) {
    try { _cached = loadConfig(upPath, projectRoot); return _cached; } catch { /* fall through */ }
  }

  // 2. Search one level of subdirectories (e.g. running graphmind from repo root
  //    while the bench-project/ sub-folder has the real config)
  const downPath = findConfigDown(projectRoot);
  if (downPath) {
    try { _cached = loadConfig(downPath, projectRoot); return _cached; } catch { /* fall through */ }
  }

  // Fallback: derive from path (for tools run before init)
  _cached = {
    projectId: deriveProjectId(projectRoot),
    projectName: deriveProjectName(projectRoot),
    userId: deriveUserId(),
    projectRoot,
  };
  return _cached;
}

/** Invalidate the cache (used by tests and re-init) */
export function resetProjectContext(): void {
  _cached = null;
}

/** Stable project ID: SHA-1 of the absolute project root path */
export function deriveProjectId(projectRoot: string): string {
  return createHash('sha1').update(projectRoot.toLowerCase().replace(/\\/g, '/')).digest('hex').slice(0, 16);
}

/** Human-readable project name: last path segment, falling back to 'unknown' */
export function deriveProjectName(projectRoot: string): string {
  return basename(projectRoot.replace(/[/\\]+$/, '')) || 'unknown';
}

/** User ID: from env, then OS username */
export function deriveUserId(): string {
  const envUser = process.env.GRAPHMIND_USER ?? process.env.USER ?? process.env.USERNAME;
  if (envUser) return envUser.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  try { return userInfo().username.toLowerCase(); } catch { return 'default'; }
}
