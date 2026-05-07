import { Router } from 'express';
import { getRecentSessions, getSessionActions } from '../../graph/queries/sessions.js';
import { getAllBugs } from '../../graph/queries/bugs.js';

const router = Router();

/** GET /api/sessions?projectId=&userId= */
router.get('/', async (req, res) => {
  const projectId = req.query.projectId as string | undefined;
  const userId    = req.query.userId    as string | undefined;
  try {
    res.json(await getRecentSessions(projectId, userId, 30));
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

/** GET /api/sessions/:id/actions?projectId= */
router.get('/:id/actions', async (req, res) => {
  const projectId = req.query.projectId as string | undefined;
  try {
    res.json(await getSessionActions(req.params.id, projectId));
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

/** GET /api/sessions/bugs?projectId= */
router.get('/bugs', async (req, res) => {
  const projectId = req.query.projectId as string | undefined;
  if (!projectId) return res.status(400).json({ error: 'projectId required' });
  try {
    res.json(await getAllBugs(projectId));
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export default router;
