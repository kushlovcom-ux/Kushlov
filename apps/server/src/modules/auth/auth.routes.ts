import { details, change } from './account';
import { ApiError } from '../../utils/ApiError';
import { Router } from 'express';
import {
  loginLimiter,
  smsLimiter,
  emailOtpLimiter,
  registerLimiter,
  passwordResetLimiter,
  refreshLimiter,
} from '../../middleware/rateLimit';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { uploadImage } from '../../middleware/upload';
import * as ctrl from './auth.controller';
import {
  forgotSchema,
  googleSchema,
  loginSchema,
  registerSchema,
  resetSchema,
} from './auth.validation';

const router = Router();
router.post('/email-otp/request', emailOtpLimiter, ctrl.emailRequest);
router.post('/email-otp/verify', loginLimiter, ctrl.emailVerify);
router.post('/sms/request', smsLimiter, ctrl.smsRequest);
router.post('/sms/verify', loginLimiter, ctrl.smsVerify);
router.post(
  '/enroll/contact',
  (req, res, next) =>
    (req.body?.step === 'request' ? (req.body.email ? emailOtpLimiter : smsLimiter) : loginLimiter)(
      req,
      res,
      next,
    ),
  ctrl.enrollContact,
);
router.post('/enroll/cancel', ctrl.cancelEnrollment);
router.get('/account', authenticate, details);
router.post('/account/change', authenticate, loginLimiter, change);

router.post(
  '/register',
  (req, _res, next) =>
    req.query.flow === '2'
      ? next()
      : next(new ApiError(426, 'Update KushLov or use the website to register.')),
  registerLimiter,
  uploadImage.single('avatar'),
  validate({ body: registerSchema }),
  ctrl.register,
);
router.post('/login', loginLimiter, validate({ body: loginSchema }), ctrl.login);
router.post('/google', loginLimiter, validate({ body: googleSchema }), ctrl.googleLogin);
router.post('/refresh', refreshLimiter, ctrl.refresh);
router.post('/logout', ctrl.logout);
router.get('/me', authenticate, ctrl.me);
router.post(
  '/forgot-password',
  passwordResetLimiter,
  validate({ body: forgotSchema }),
  ctrl.forgotPassword,
);
router.post(
  '/reset-password',
  passwordResetLimiter,
  validate({ body: resetSchema }),
  ctrl.resetPassword,
);

export default router;
