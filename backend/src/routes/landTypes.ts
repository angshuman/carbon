import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { listLandTypes, getLandTypeProvider } from '../services/landTypes/registry';
import { NotFoundError } from '../utils/errors';

const router = Router();

/** Public list of supported land types (auth optional but we keep consistent) */
router.get('/', authenticate, (_req, res) => {
  res.json({ landTypes: listLandTypes() });
});

router.get('/:slug', authenticate, (req, res) => {
  const slug = String(req.params.slug);
  const provider = getLandTypeProvider(slug);
  if (!provider) throw new NotFoundError(`Land type "${slug}" not found`);
  res.json({ landType: provider.meta });
});

export default router;
