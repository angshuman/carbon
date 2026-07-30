import { Router } from 'express';
import authRoutes from './auth';
import organizationRoutes from './organizations';
import regionRoutes from './regions';
import calculationRoutes from './calculations';
import reportRoutes from './reports';
import landTypeRoutes from './landTypes';
import { isGeeConfigured } from '../services/gee';
import { isOpenAiConfigured } from '../services/openai';

const router = Router();

router.get('/health', (_req, res) => {
  const geeConfigured = isGeeConfigured();
  res.json({
    status: 'ok',
    services: {
      gee: geeConfigured ? 'configured' : 'not_configured',
      geeMode: geeConfigured ? 'live' : process.env.GEE_ALLOW_MOCK === 'true' ? 'mock_allowed' : 'live_required',
      openai: isOpenAiConfigured() ? 'configured' : 'template',
    },
  });
});

router.use('/auth', authRoutes);
router.use('/organizations', organizationRoutes);
router.use('/regions', regionRoutes);
router.use('/calculations', calculationRoutes);
router.use('/reports', reportRoutes);
router.use('/land-types', landTypeRoutes);

export default router;
