import { Router } from 'express';
import { ctrlWrapper } from '../utils/ctrlWrapper.js';
import { validateBody } from '../middlewares/validateBody.js';
import { csrfOrigin } from '../middlewares/csrfOrigin.js';
import {
  registerController,
  loginController,
  logoutController,
  refreshSessionController,
  forgotPasswordController,
  resetPasswordController,
} from '../controllers/auth.js';
import {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from '../validation/auth.js';

const router = Router();

// Mounted on the whole router rather than on the two routes that strictly need
// it. Every route below is reached from our frontend with an Origin header, or
// from a non-browser client with none, so none of them is broken by this; and
// mounting it here means the next /auth route added is covered the day it is
// written instead of the day someone remembers it.
//
// The password reset flow survives this: the email links to
// `${FRONTEND_URL}/reset-password?token=...` (services/auth.js), which is a page
// on the frontend, not a route on this API. Clicking it sends this server no
// request at all. The POST /auth/reset-password that the page then makes is an
// ordinary fetch from our own origin and passes the check.
router.use(csrfOrigin);

router.post(
  '/register',
  validateBody(registerSchema),
  ctrlWrapper(registerController),
);

router.post('/login', validateBody(loginSchema), ctrlWrapper(loginController));

router.post('/logout', ctrlWrapper(logoutController));

router.get('/session', ctrlWrapper(refreshSessionController));

router.post(
  '/forgot-password',
  validateBody(forgotPasswordSchema),
  ctrlWrapper(forgotPasswordController),
);

router.post(
  '/reset-password',
  validateBody(resetPasswordSchema),
  ctrlWrapper(resetPasswordController),
);

export default router;
