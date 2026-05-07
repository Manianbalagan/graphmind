import { logAction } from '../graph/queries/sessions.js';
import { chargeTokens } from '../memory/token-ledger.js';
import { indexFile } from '../indexer/file-indexer.js';
import { extractAndStoreSymbols } from '../indexer/symbol-extractor.js';
import { traceAndStoreDependencies } from '../indexer/dependency-tracer.js';
import { indexFileEmbedding } from '../embeddings/semantic-search.js';
import { resolve, relative } from 'path';
import { randomUUID } from 'crypto';

interface PostWriteInput { file_path?: string; path?: string; content?: string; new_string?: string; }

export async function handlePostWrite(input: PostWriteInput, sessionId: string, projectId: string): Promise<void> {
  try {
    const filePath    = input.file_path ?? input.path ?? '';
    const content     = input.content   ?? input.new_string ?? '';
    const projectRoot = process.cwd();
    const absolutePath  = resolve(projectRoot, filePath);
    const relativePath  = relative(projectRoot, absolutePath).replace(/\\/g, '/');

    const now    = Date.now();
    const tokens = await chargeTokens(sessionId, content);

    setImmediate(async () => {
      try {
        await indexFile(absolutePath, projectRoot, projectId);
        await extractAndStoreSymbols(absolutePath, relativePath, projectId);
        await traceAndStoreDependencies(absolutePath, relativePath, projectRoot, projectId);
        await indexFileEmbedding(relativePath, projectRoot, projectId);
      } catch { /* silent background failure */ }
    });

    await logAction(sessionId, {
      id: randomUUID(), type: 'write', tool: 'Write',
      input: filePath, output: content.slice(0, 500),
      timestamp: now, tokenEstimate: tokens,
    }, [relativePath]);
  } catch { /* must not crash */ }
}
