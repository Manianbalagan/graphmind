import { Router } from 'express';
import { searchFiles, searchSymbols } from '../../embeddings/semantic-search.js';
import { getBlastRadius } from '../../graph/queries/files.js';

const router = Router();

router.get('/', async (req, res) => {
  const query     = String(req.query.q ?? '');
  const projectId = req.query.projectId as string | undefined;
  if (!query) return res.json({ files: [], symbols: [] });
  try {
    const [files, symbols] = await Promise.all([
      searchFiles(query, 8, projectId),
      searchSymbols(query, 8, projectId),
    ]);
    res.json({ files, symbols });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.get('/blast-radius', async (req, res) => {
  const path      = String(req.query.path ?? '');
  const projectId = req.query.projectId as string | undefined;
  if (!path) return res.json([]);
  try {
    res.json(await getBlastRadius(path, projectId ?? ''));
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export default router;
