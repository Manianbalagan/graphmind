import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import graphRoutes from './routes/graph.js';
import sessionRoutes from './routes/sessions.js';
import searchRoutes from './routes/search.js';
import docsRoutes from './routes/docs.js';
import chatRoutes from './routes/chat.js';
import importRoutes from './routes/import.js';
import { getSchemaStats } from '../graph/schema.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function createServer() {
  const app = express();
  app.use(express.json());

  const publicDir = join(__dirname, 'public');
  app.use(express.static(publicDir));

  app.use('/api/graph', graphRoutes);
  app.use('/api/sessions', sessionRoutes);
  app.use('/api/search', searchRoutes);
  app.use('/api/docs', docsRoutes);
  app.use('/api/chat', chatRoutes);
  app.use('/api/import', importRoutes);
  app.use('/api/bridge', importRoutes);   // Bridge Mode uses same router (/status)

  app.get('/api/stats', async (_req, res) => {
    try {
      const stats = await getSchemaStats();
      res.json(stats);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.get('*', (_req, res) => {
    res.sendFile(join(publicDir, 'index.html'));
  });

  return app;
}

export function startServer(port = 7890): void {
  const app = createServer();
  app.listen(port, () => {
    console.log(`GraphMind UI running at http://localhost:${port}`);
  });
}
