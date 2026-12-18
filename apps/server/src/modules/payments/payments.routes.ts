import { Role } from '@kushlov/types';
import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize, optionalAuth } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import * as ctrl from './payments.controller';

const router = Router();

// Webhook is public (verified via signature) and uses the raw body parser
// registered in app.ts before json parsing.
router.post('/webhook', ctrl.webhook);

router.get('/packages', optionalAuth, ctrl.listPackages);

router.use(authenticate);
router.post(
  '/purchase',
  validate({ body: z.object({ packageId: z.string().min(1) }) }),
  ctrl.purchaseDiamonds,
);
const params = z.object({ paymentId: z.string().regex(/^[a-f0-9]{24}$/i) });
router.post(
  '/:paymentId/verify',
  validate({
    params,
    body: z.object({
      razorpay_payment_id: z.string().regex(/^pay_[a-zA-Z0-9]+$/),
      razorpay_order_id: z.string().regex(/^order_[a-zA-Z0-9]+$/),
      razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/i),
    }),
  }),
  ctrl.verifyPayment,
);
router.post(
  '/:paymentId/refund',
  authorize(Role.Admin),
  validate({ params, body: z.object({}).strict() }),
  ctrl.refundPayment,
);
router.get('/', ctrl.listMyPayments);

export default router;
