import { Router } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { loadProjectContext } from '../../graph/project-context.js';
import { searchFiles, searchSymbols } from '../../embeddings/semantic-search.js';
import { getSymbolsForFile } from '../../graph/queries/symbols.js';

const router = Router();

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

async function buildContext(message: string, projectId: string): Promise<string> {
  const [files, symbols] = await Promise.all([
    searchFiles(message, 4, projectId).catch(() => []),
    searchSymbols(message, 6, projectId).catch(() => []),
  ]);

  const parts: string[] = ['## Codebase Context\n'];

  if (files.length) {
    parts.push('### Relevant Files');
    for (const f of files) {
      parts.push(`- \`${f.path}\` (~${f.tokenCount ?? 0} tokens)`);
      try {
        const syms = await getSymbolsForFile(f.path, projectId);
        if (syms.length) {
          parts.push(`  Symbols: ${syms.slice(0, 6).map((s) => `\`${s.name}\``).join(', ')}`);
        }
      } catch { /* non-fatal */ }
    }
    parts.push('');
  }

  if (symbols.length) {
    parts.push('### Relevant Symbols');
    for (const s of symbols) {
      parts.push(`- \`${s.name}\` (${s.type}) in \`${s.filePath}\``);
      if (s.signature && s.signature !== s.name) {
        parts.push(`  \`${s.signature.slice(0, 120)}\``);
      }
    }
    parts.push('');
  }

  return parts.join('\n');
}

router.post('/', async (req, res) => {
  const { message, history = [], projectId: bodyProjectId } = req.body as {
    message: string; history?: ChatMessage[]; projectId?: string;
  };
  if (!message) return res.status(400).json({ error: 'message required' });

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'ANTHROPIC_API_KEY not set' });

  try {
    const projectId = bodyProjectId || loadProjectContext().projectId;
    const context = await buildContext(message, projectId);
    const client = new Anthropic({ apiKey });
    const messages: Anthropic.MessageParam[] = [
      ...history.map((h) => ({ role: h.role, content: h.content } as Anthropic.MessageParam)),
      { role: 'user', content: message },
    ];
    const response = await client.messages.create({
      model: 'claude-opus-4-5',
      max_tokens: 2048,
      system: `You are a code assistant with deep knowledge of this codebase via GraphMind.\nUse the context below to answer questions accurately.\n\n${context}`,
      messages,
    });
    const text = response.content.find((c) => c.type === 'text')?.text ?? '';
    res.json({ reply: text });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.get('/stream', async (req, res) => {
  const message   = String(req.query.message ?? '');
  const projectId = (req.query.projectId as string) || undefined;
  const historyRaw = req.query.history as string | undefined;

  if (!message) return res.status(400).json({ error: 'message required' });

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(503).json({ error: 'ANTHROPIC_API_KEY not set' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (data: object) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    const resolvedProjectId = projectId || loadProjectContext().projectId;
    const context = await buildContext(message, resolvedProjectId);
    const client  = new Anthropic({ apiKey });

    let history: ChatMessage[] = [];
    if (historyRaw) { try { history = JSON.parse(historyRaw); } catch { /* ignore */ } }

    const messages: Anthropic.MessageParam[] = [
      ...history.map((h) => ({ role: h.role, content: h.content } as Anthropic.MessageParam)),
      { role: 'user', content: message },
    ];

    const stream = await client.messages.create({
      model: 'claude-opus-4-5',
      max_tokens: 2048,
      system: `You are a code assistant with deep knowledge of this codebase via GraphMind.\nUse the context below to answer questions accurately.\n\n${context}`,
      messages,
      stream: true,
    });

    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        send({ text: event.delta.text });   // key is 'text' not 'token'
      }
    }
    send({ done: true });
    res.end();
  } catch (err) {
    send({ error: String(err) });
    res.end();
  }
});

export default router;
