import { updateFileAccessed } from '../graph/queries/files.js';
import { logAction } from '../graph/queries/sessions.js';
import { chargeTokens } from '../memory/token-ledger.js';
import { randomUUID } from 'crypto';

interface PostReadInput { file_path: string; content?: string }

export async function handlePostRead(input: PostReadInput, sessionId: string, projectId: string): Promise<void> {
  try {
    const now    = Date.now();
    const tokens = await chargeTokens(sessionId, input.content ?? '');
    await Promise.all([
      updateFileAccessed(input.file_path, projectId, now),
      logAction(sessionId, {
        id: randomUUID(), type: 'read', tool: 'Read',
        input: input.file_path, output: (input.content ?? '').slice(0, 500),
        timestamp: now, tokenEstimate: tokens,
      }, [input.file_path]),
    ]);
  } catch { /* post hooks must not crash */ }
}
