import { createSession, endSession, getSession } from '../graph/queries/sessions.js';
import { loadProjectContext } from '../graph/project-context.js';
import { randomUUID } from 'crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { resolve } from 'path';

const STATE_DIR  = resolve(process.cwd(), '.graphmind');
const SESSION_FILE = resolve(STATE_DIR, 'session.json');

/** 4-hour session expiry */
const SESSION_TTL_MS = 4 * 60 * 60 * 1000;

interface SessionState {
  id: string;
  projectId: string;
  userId: string;
  startedAt: number;
}

function ensureStateDir(): void {
  if (!existsSync(STATE_DIR)) mkdirSync(STATE_DIR, { recursive: true });
}

function readSessionState(): SessionState | null {
  try {
    if (!existsSync(SESSION_FILE)) return null;
    const state = JSON.parse(readFileSync(SESSION_FILE, 'utf-8')) as SessionState;
    if (!state.id) return null;
    if (Date.now() - state.startedAt > SESSION_TTL_MS) return null;
    return state;
  } catch {
    return null;
  }
}

export function getCurrentSessionId(): string | null {
  return readSessionState()?.id ?? null;
}

export async function getOrCreateSession(): Promise<string> {
  const ctx = loadProjectContext();
  const existing = readSessionState();

  if (existing && existing.projectId === ctx.projectId) {
    const session = await getSession(existing.id);
    if (session) return existing.id;
  }

  return startNewSession();
}

export async function startNewSession(): Promise<string> {
  ensureStateDir();
  const ctx = loadProjectContext();
  const id = randomUUID();
  const startedAt = Date.now();

  await createSession({
    id,
    projectId: ctx.projectId,
    userId: ctx.userId,
    startedAt,
    totalTokens: 0,
    summary: '',
  });

  const state: SessionState = { id, projectId: ctx.projectId, userId: ctx.userId, startedAt };
  writeFileSync(SESSION_FILE, JSON.stringify(state));
  return id;
}

export async function finishSession(sessionId: string, summary: string): Promise<void> {
  await endSession(sessionId, Date.now(), summary);
  if (existsSync(SESSION_FILE)) writeFileSync(SESSION_FILE, '{}');
}
