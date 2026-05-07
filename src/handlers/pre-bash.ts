import { buildBashContext } from '../memory/context-engine.js';
import { HookResponse } from './pre-read.js';

interface PreBashInput { command: string }

const DANGEROUS_PATTERNS = [
  /rm\s+-rf\s+\/(?!\s)/,
  /DROP\s+TABLE/i,
  /DELETE\s+FROM\s+\w+\s*;?\s*$/i,
  /format\s+c:/i,
];

export async function handlePreBash(input: PreBashInput, _sessionId: string, projectId: string): Promise<HookResponse> {
  try {
    for (const p of DANGEROUS_PATTERNS) {
      if (p.test(input.command)) {
        return { decision: 'block', reason: `Potentially destructive command blocked: ${input.command}` };
      }
    }
    const context = await buildBashContext(input.command, projectId);
    return { decision: 'continue', context: context || undefined };
  } catch {
    return { decision: 'continue' };
  }
}
