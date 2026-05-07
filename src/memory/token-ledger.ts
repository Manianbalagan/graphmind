import { addTokensToSession } from '../graph/queries/sessions.js';

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export async function chargeTokens(sessionId: string, ...texts: string[]): Promise<number> {
  const total = texts.reduce((sum, t) => sum + estimateTokens(t), 0);
  await addTokensToSession(sessionId, total);
  return total;
}
