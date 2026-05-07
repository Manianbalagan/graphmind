import { Router } from 'express';
import { existsSync, readFileSync, readdirSync } from 'fs';
import { resolve } from 'path';
import { loadProjectContext } from '../../graph/project-context.js';
import { getAllSymbols, getSymbolsForFile } from '../../graph/queries/symbols.js';
import { runQuery } from '../../graph/client.js';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const router = Router();
const __dirname = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(__dirname, '..', '..', '..', 'bin', 'graphmind.js');

async function resolveProjectRoot(projectId?: string): Promise<string> {
  const serverRoot = loadProjectContext().projectRoot;
  if (!projectId) return serverRoot;
  try {
    const rows = await runQuery<{ root: string }>(
      `MATCH (p:Project {id: $projectId}) RETURN p.root AS root`,
      { projectId }
    );
    return rows[0]?.root ?? serverRoot;
  } catch {
    return serverRoot;
  }
}

router.get('/report', async (req, res) => {
  const root = await resolveProjectRoot(req.query.projectId as string);
  const path = resolve(root, 'graphmind-out', 'GRAPH_REPORT.md');
  if (!existsSync(path)) return res.json({ exists: false, content: '' });
  res.json({ exists: true, content: readFileSync(path, 'utf-8') });
});

router.get('/wiki', async (req, res) => {
  const root    = await resolveProjectRoot(req.query.projectId as string);
  const wikiDir = resolve(root, 'graphmind-out', 'wiki');
  if (!existsSync(wikiDir)) return res.json({ exists: false, pages: [] });
  const pages = readdirSync(wikiDir)
    .filter(f => f.endsWith('.md'))
    .map(f => ({ name: f.replace('.md', ''), file: f }));
  res.json({ exists: true, pages });
});

router.get('/wiki/:page', async (req, res) => {
  const root = await resolveProjectRoot(req.query.projectId as string);
  const file = req.params.page.replace(/[^a-z0-9\-]/gi, '') + '.md';
  const path = resolve(root, 'graphmind-out', 'wiki', file);
  if (!existsSync(path)) return res.status(404).json({ error: 'Not found' });
  res.json({ content: readFileSync(path, 'utf-8') });
});

router.get('/arch', async (req, res) => {
  const root = await resolveProjectRoot(req.query.projectId as string);
  const path = resolve(root, 'graphmind-out', 'ARCHITECTURE.md');
  if (!existsSync(path)) return res.json({ exists: false, content: '' });
  res.json({ exists: true, content: readFileSync(path, 'utf-8') });
});

async function handleGenerate(
  type: string,
  projectId: string | undefined,
  res: import('express').Response
): Promise<void> {
  const projectRoot = await resolveProjectRoot(projectId);
  const commands = type === 'report' ? ['report']
                 : type === 'wiki'   ? ['wiki']
                 : type === 'arch'   ? ['arch']
                 : ['arch', 'report', 'wiki'];

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (msg: string) => res.write(`data: ${JSON.stringify({ msg })}\n\n`);
  send(`Project root: ${projectRoot}`);

  const runNext = (cmds: string[]) => {
    if (!cmds.length) {
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
      return;
    }
    const [cmd, ...rest] = cmds;
    send(`Running graphmind ${cmd}…`);
    const child = spawn(process.execPath, [BIN, cmd], { cwd: projectRoot, env: process.env });
    child.stdout.on('data', (d: Buffer) => {
      d.toString().split('\n').filter(Boolean).forEach(line => send(line));
    });
    child.stderr.on('data', (d: Buffer) => {
      d.toString().split('\n').filter(Boolean).forEach(line => send(line));
    });
    child.on('close', (code: number) => {
      if (code !== 0) send(`⚠️  graphmind ${cmd} exited with code ${code}`);
      runNext(rest);
    });
  };

  runNext(commands);
}

router.get('/generate-stream', async (req, res) => {
  const type      = (req.query.type      as string) || 'both';
  const projectId = (req.query.projectId as string) || undefined;
  await handleGenerate(type, projectId, res);
});

router.post('/generate', async (req, res) => {
  const { type = 'both', projectId } = req.body as { type?: string; projectId?: string };
  await handleGenerate(type, projectId, res);
});

router.get('/functions', async (req, res) => {
  try {
    const projectId = (req.query.projectId as string) || loadProjectContext().projectId;
    const kind = (req.query.kind as string) || 'function';
    const file = req.query.file as string | undefined;
    const symbols = file
      ? await getSymbolsForFile(file, projectId).then((s) =>
          kind === 'all' ? s : s.filter((x) => x.type === kind))
      : await getAllSymbols(projectId, kind === 'all' ? undefined : kind);
    res.json({ symbols });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.get('/functions.md', async (req, res) => {
  try {
    const projectId  = (req.query.projectId as string) || loadProjectContext().projectId;
    const projectRoot = await resolveProjectRoot(projectId);
    const kind = (req.query.kind as string) || 'function';
    const file = req.query.file as string | undefined;
    const symbols = file
      ? await getSymbolsForFile(file, projectId).then((s) =>
          kind === 'all' ? s : s.filter((x) => x.type === kind))
      : await getAllSymbols(projectId, kind === 'all' ? undefined : kind);

    const { relative } = await import('path');
    const grouped = new Map<string, typeof symbols>();
    for (const sym of symbols) {
      const arr = grouped.get(sym.filePath) ?? [];
      arr.push(sym);
      grouped.set(sym.filePath, arr);
    }
    const lines: string[] = ['# Function Documentation', '', `*${symbols.length} symbol(s) across ${grouped.size} file(s)*`, ''];
    for (const [filePath, syms] of grouped) {
      const rel = relative(projectRoot, filePath).replace(/\\/g, '/');
      lines.push(`## \`${rel}\`\n`);
      for (const sym of syms) {
        lines.push(`### \`${sym.name}\``);
        lines.push(`- **Kind:** ${sym.type}  **Line:** ${sym.line}`);
        if (sym.signature && sym.signature !== sym.name) {
          const sig = sym.signature.length > 300 ? sym.signature.slice(0, 297) + '…' : sym.signature;
          lines.push(`\`\`\`\n${sig}\n\`\`\``);
        }
        lines.push('');
      }
    }
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.send(lines.join('\n'));
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export default router;
