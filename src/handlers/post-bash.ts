import { logAction } from '../graph/queries/sessions.js';
import { createBug } from '../graph/queries/bugs.js';
import { chargeTokens } from '../memory/token-ledger.js';
import { randomUUID } from 'crypto';

interface PostBashInput { command: string; stdout?: string; stderr?: string; exit_code?: number; }

const ERROR_PATTERNS = [/error:/i, /exception:/i, /failed:/i, /ENOENT/, /cannot find/i, /not found/i, /permission denied/i, /syntax error/i];

function extractErrorContext(output: string): string | null {
  const errorLine = output.split('\n').find((l) => ERROR_PATTERNS.some((p) => p.test(l)));
  return errorLine ? errorLine.trim().slice(0, 200) : null;
}

export async function handlePostBash(input: PostBashInput, sessionId: string, projectId: string): Promise<void> {
  try {
    const output = `${input.stdout ?? ''}\n${input.stderr ?? ''}`.trim();
    const now    = Date.now();
    const tokens = await chargeTokens(sessionId, input.command, output);

    if ((input.exit_code ?? 0) !== 0) {
      const errorContext = extractErrorContext(output);
      if (errorContext) await createBug(`Bash error: ${input.command.slice(0, 80)} → ${errorContext}`, projectId);
    }

    await logAction(sessionId, {
      id: randomUUID(), type: 'bash', tool: 'Bash',
      input: input.command, output: output.slice(0, 1000),
      timestamp: now, tokenEstimate: tokens,
    });
  } catch { /* must not crash */ }
}
