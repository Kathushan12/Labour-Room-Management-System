import { Request, Response, NextFunction } from 'express';
import { pushSubscriptionSchema, pushUnsubscribeSchema } from '@lrms/shared';
import { PushRequestContext, pushSubscriptionService } from './push-subscription.service.js';

function requestContext(req: Request): PushRequestContext {
  return {
    userAgent: req.get('user-agent') ?? null,
    ipAddress: req.ip || req.socket.remoteAddress || null,
    requestId: req.id ? String(req.id) : null,
  };
}

export class PushController {
  getVapidPublicKey(req: Request, res: Response, next: NextFunction): void {
    try {
      const result = pushSubscriptionService.getVapidPublicKey(req.user!);
      res.status(200).json({ success: true, data: result, timestamp: new Date().toISOString() });
    } catch (err) {
      next(err);
    }
  }

  async subscribe(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const input = pushSubscriptionSchema.parse(req.body);
      const result = await pushSubscriptionService.subscribe(req.user!, input, requestContext(req));
      res.status(200).json({ success: true, data: result, timestamp: new Date().toISOString() });
    } catch (err) {
      next(err);
    }
  }

  async unsubscribe(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { endpoint } = pushUnsubscribeSchema.parse(req.body);
      const result = await pushSubscriptionService.unsubscribe(
        req.user!,
        endpoint,
        requestContext(req),
      );
      res.status(200).json({ success: true, data: result, timestamp: new Date().toISOString() });
    } catch (err) {
      next(err);
    }
  }
}

export const pushController = new PushController();
