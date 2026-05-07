import { buildWriteContext } from '../memory/context-engine.js';
import { HookResponse } from './pre-read.js';

interface PreWriteInput { file_path?: string; path?: string; content?: string; new_string?: string; }

export async function handlePreWrite(input: PreWriteInput, _sessionId: string, projectId: string): Promise<HookResponse> {
  try {
    const filePath = input.file_path ?? input.path ?? '';
    const content  = input.content  ?? input.new_string ?? '';
    const { violations, context } = await buildWriteContext(filePath, content, projectId);
    if (violations.length > 0) {
      return { decision: 'block', reason: `Convention violations: ${violations.join(', ')}. ${context}`, context };
    }
    return { decision: 'continue', context };
  } catch {
    return { decision: 'continue' };
  }
}
