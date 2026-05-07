/**
 * Import routes:
 *  POST /api/import/zip          — upload a ZIP file, extract & index it
 *  POST /api/import/github       — clone a public GitHub repo URL & index it
 *  GET  /api/bridge/status       — Bridge Mode health check (used by browser UI)
 */

import { Router } from 'express';
import multer from 'multer';
import AdmZip from 'adm-zip';
import { mkdirSync, rmSync, existsSync } from 'fs';
import { join, resolve } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { loadProjectContext } from '../../graph/project-context.js';
import { indexDirectory } from '../../indexer/file-indexer.js';

const execFileAsync = promisify(execFile);
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

// ── Bridge Mode ───────────────────────────────────────────────────────────────

/** GET /api/bridge/status — browser UI pings this to detect a running local server */
router.get('/status', (_req, res) => {
  const { projectName, projectId, projectRoot } = loadProjectContext();
  res.json({
    ok: true,
    version: '0.2.0',
    projectName,
    projectId,
    projectRoot,
    timestamp: Date.now(),
  });
});

// ── ZIP import ────────────────────────────────────────────────────────────────

/** POST /api/import/zip — multipart upload, field name: "file" */
router.post('/zip', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded. Field name must be "file".' });

  const extractDir = join(tmpdir(), `graphmind-import-${randomUUID()}`);
  try {
    mkdirSync(extractDir, { recursive: true });
    const zip = new AdmZip(req.file.buffer);
    zip.extractAllTo(extractDir, true);

    const { projectId } = loadProjectContext();
    const indexed = await indexDirectory(extractDir, extractDir, projectId);

    res.json({
      ok: true,
      message: `Indexed ${indexed} files from ZIP.`,
      indexed,
      extractedTo: extractDir,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
  // Leave extracted dir for potential follow-up queries; cleanup on next import
});

// ── GitHub import ─────────────────────────────────────────────────────────────

/** POST /api/import/github  { url: "https://github.com/owner/repo" } */
router.post('/github', async (req, res) => {
  const { url } = req.body as { url?: string };
  if (!url || !url.startsWith('https://github.com/')) {
    return res.status(400).json({ error: 'Provide a valid public GitHub URL.' });
  }

  const cloneDir = join(tmpdir(), `graphmind-gh-${randomUUID()}`);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (msg: string) => res.write(`data: ${JSON.stringify({ msg })}\n\n`);

  try {
    send(`Cloning ${url}…`);
    mkdirSync(cloneDir, { recursive: true });

    await execFileAsync('git', ['clone', '--depth=1', url, cloneDir]);
    send('Clone complete. Indexing…');

    const { projectId } = loadProjectContext();
    const indexed = await indexDirectory(cloneDir, cloneDir, projectId);

    send(`Done. Indexed ${indexed} files.`);
    res.write(`data: ${JSON.stringify({ done: true, indexed })}\n\n`);
  } catch (err) {
    send(`Error: ${String(err)}`);
    res.write(`data: ${JSON.stringify({ done: true, error: String(err) })}\n\n`);
    // Clean up failed clone
    if (existsSync(cloneDir)) rmSync(cloneDir, { recursive: true, force: true });
  }
  res.end();
});

export default router;
