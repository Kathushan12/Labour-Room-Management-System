import { Router } from 'express';
import { createAuthenticateMiddleware } from '../../common/middleware/auth.middleware.js';
import { csrfProtection } from '../../common/middleware/csrf.middleware.js';
import { pushController } from './push.controller.js';

const router = Router();
const authenticate = createAuthenticateMiddleware();

router.use(authenticate);

router.get('/vapid-public-key', pushController.getVapidPublicKey.bind(pushController));

router.post('/subscriptions', csrfProtection, pushController.subscribe.bind(pushController));

router.delete('/subscriptions', csrfProtection, pushController.unsubscribe.bind(pushController));

export const pushRoutes = router;
