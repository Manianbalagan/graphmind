import { buildReadContext } from '../memory/context-engine.js';

interface PreReadInput { file_path: string }

export interface HookResponse {
  decision: 'block' | 'continue';
  reason?: string;
  context?: string;
}

export async function handlePreRead(input: PreReadInput, sessionId: string, projectId: string): Promise<HookResponse> {
  try {
    const { alreadyRead, context } = await buildReadContext(input.file_path, sessionId, projectId);
    if (alreadyRead) {
      return { decision: 'block', reason: `File already read this session. ${context}`, context };
    }
    return { decision: 'continue', context };
  } catch {
    return { decision: 'continue' };
  }
}
