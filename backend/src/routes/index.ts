import { Router } from 'express';
import authRoutes from './auth';
import organizationRoutes from './organizations';
import regionRoutes from './regions';
import calculationRoutes from './calculations';
import reportRoutes from './reports';
import landTypeRoutes from './landTypes';
import reforestationRoutes from './reforestation';
import speciesRoutes from './species';
import billingRoutes from './billing';
import adminRoutes from './admin';
import { isGeeConfigured } from '../services/gee';
import { isOpenAiConfigured } from '../services/openai';
import { isStripeConfigured } from '../services/billing/stripeClient';
import { speciesDatasetStatus } from '../services/species/dataset';

const router = Router();

router.get('/health', (_req, res) => {
  const geeConfigured = isGeeConfigured();
  res.json({
    status: 'ok',
    services: {
      gee: geeConfigured ? 'live' : 'not_configured',
      openai: isOpenAiConfigured() ? 'configured' : 'template',
      stripe: isStripeConfigured() ? 'configured' : 'not_configured',
    },
    products: ['ground_analysis', 'reforestation', 'species_screening'],
    speciesDataset: speciesDatasetStatus(),
  });
});

router.use('/auth', authRoutes);
router.use('/organizations', organizationRoutes);
router.use('/regions', regionRoutes);
router.use('/calculations', calculationRoutes);
router.use('/reports', reportRoutes);
router.use('/land-types', landTypeRoutes);
router.use('/reforestation', reforestationRoutes);
router.use('/species', speciesRoutes);
router.use('/billing', billingRoutes);
router.use('/admin', adminRoutes);

export default router;
