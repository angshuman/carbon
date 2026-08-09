import { Router } from 'express';
import authRoutes from './auth';
import organizationRoutes from './organizations';
import regionRoutes from './regions';
import calculationRoutes from './calculations';
import reportRoutes from './reports';
import landTypeRoutes from './landTypes';
import reforestationRoutes from './reforestation';
import { isGeeConfigured } from '../services/gee';
import { isOpenAiConfigured } from '../services/openai';

const router = Router();

router.get('/health', (_req, res) => {
  const geeConfigured = isGeeConfigured();
  res.json({
    status: 'ok',
    services: {
      gee: geeConfigured ? 'live' : 'not_configured',
      openai: isOpenAiConfigured() ? 'configured' : 'template',
    },
    products: ['ground_analysis', 'reforestation'],
  });
});

router.use('/auth', authRoutes);
router.use('/organizations', organizationRoutes);
router.use('/regions', regionRoutes);
router.use('/calculations', calculationRoutes);
router.use('/reports', reportRoutes);
router.use('/land-types', landTypeRoutes);
router.use('/reforestation', reforestationRoutes);

export default router;
