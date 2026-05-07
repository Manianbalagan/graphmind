import { getRecentSessions, getSessionActions } from '../graph/queries/sessions.js';
import { loadProjectContext } from '../graph/project-context.js';

export async function runReplay(sessionId?: string): Promise<void> {
  const { projectId } = loadProjectContext();

  if (!sessionId) {
    const sessions = await getRecentSessions(projectId, undefined, 10);
    if (!sessions.length) { console.log('No sessions recorded yet.'); return; }
    console.log(`Recent sessions (project: ${projectId})\n`);
    sessions.forEach((s, i) => {
      const start  = new Date(s.startedAt).toLocaleString();
      const end    = s.endedAt ? new Date(s.endedAt).toLocaleString() : 'active';
      const tokens = s.totalTokens?.toLocaleString() ?? '0';
      console.log(`  ${String(i + 1).padStart(2)}. ${s.id.slice(0, 8)}  ${start} → ${end}  ~${tokens} tokens  [${s.userId}]`);
      if (s.summary) console.log(`      ${s.summary.slice(0, 80)}`);
    });
    console.log('\nRun: graphmind replay <session-id-prefix>');
    return;
  }

  const sessions = await getRecentSessions(projectId, undefined, 50);
  const match    = sessions.find((s) => s.id.startsWith(sessionId));
  if (!match) { console.error(`Session not found: ${sessionId}`); process.exit(1); }

  const actions = await getSessionActions(match.id, projectId);
  console.log(`Session : ${match.id}`);
  console.log(`User    : ${match.userId}`);
  console.log(`Started : ${new Date(match.startedAt).toLocaleString()}`);
  console.log(`Tokens  : ~${match.totalTokens?.toLocaleString()}`);
  console.log(`Actions : ${actions.length}\n`);

  actions.forEach((a, i) => {
    const time = new Date(a.timestamp).toLocaleTimeString();
    const icon = ({ read: '📖', write: '✏️', bash: '🖥', search: '🔍', other: '•' } as Record<string, string>)[a.type] ?? '•';
    console.log(`  ${String(i + 1).padStart(3)}. ${icon} [${time}] ${a.tool.padEnd(8)} ${a.input.slice(0, 70)}`);
    if (a.output) console.log(`       → ${a.output.slice(0, 60)}`);
  });
}
