import { DataSource } from 'typeorm';
import webpush, { WebPushError } from 'web-push';
import { AppDataSource } from '../../config/database.js';
import { PushSubscription } from '../../database/entities/index.js';
import { logger } from '../../common/logging/logger.js';
import { isPushConfigured } from './push.config.js';
import { PushSubscriptionService, pushSubscriptionService } from './push-subscription.service.js';

// Socket timeout for one push service request, so a stalled request cannot pile up.
const SEND_TIMEOUT_MS = 10_000;
const GONE_STATUS_CODES = [404, 410];

/** What a locked phone receives: identifiers only, never patient or clinical text. */
export interface EscalationPushPayload {
  type: 'ESCALATION_ALERT';
  escalationId: string;
  escalationRef: string;
  bedCode: string | null;
  url: '/';
}

export interface PushSendOptions {
  ttlSeconds: number;
  // At most 32 base64url characters; a newer message with the same topic replaces a queued one.
  topic: string;
}

export interface PushSendResult {
  attempted: number;
  succeeded: number;
  errorCode: string | null;
}

type SendNotification = typeof webpush.sendNotification;

export class WebPushService {
  constructor(
    private dataSource: DataSource = AppDataSource,
    private subscriptions: PushSubscriptionService = pushSubscriptionService,
    private send: SendNotification = webpush.sendNotification,
    private configured: () => boolean = isPushConfigured,
  ) {}

  isEnabled(): boolean {
    return this.configured();
  }

  /** Sends to every device the user registered. Never throws. */
  async sendToUser(
    userId: string,
    payload: EscalationPushPayload,
    options: PushSendOptions,
  ): Promise<PushSendResult> {
    const result: PushSendResult = { attempted: 0, succeeded: 0, errorCode: null };
    if (!this.isEnabled()) return result;

    try {
      const records = await this.dataSource.manager.find(PushSubscription, { where: { userId } });
      const body = JSON.stringify(payload);
      const errors = await Promise.all(records.map((r) => this.sendOne(r, body, options)));

      result.attempted = records.length;
      result.succeeded = errors.filter((e) => e === null).length;
      result.errorCode = errors.find((e) => e !== null) ?? null;
    } catch (err) {
      logger.error(
        { service: 'web-push', errName: (err as Error)?.name },
        'Failed loading push subscriptions',
      );
    }
    return result;
  }

  /** Returns null on success, otherwise a short error code. */
  private async sendOne(
    record: PushSubscription,
    body: string,
    options: PushSendOptions,
  ): Promise<string | null> {
    try {
      await this.send(this.subscriptions.decrypt(record), body, {
        TTL: options.ttlSeconds,
        urgency: 'high',
        topic: options.topic,
        timeout: SEND_TIMEOUT_MS,
      });
    } catch (err) {
      // WebPushError carries the endpoint, so only the status code is logged.
      const statusCode = err instanceof WebPushError ? err.statusCode : null;
      await this.recordFailure(record.id, statusCode);
      return statusCode ? `HTTP_${statusCode}` : 'SEND_FAILED';
    }

    await this.dataSource.manager
      .update(PushSubscription, { id: record.id }, { lastSuccessAt: new Date() })
      .catch(() => undefined);
    return null;
  }

  private async recordFailure(subscriptionId: string, statusCode: number | null): Promise<void> {
    const gone = statusCode !== null && GONE_STATUS_CODES.includes(statusCode);
    try {
      if (gone) {
        await this.dataSource.manager.delete(PushSubscription, { id: subscriptionId });
      } else {
        await this.dataSource.manager.update(
          PushSubscription,
          { id: subscriptionId },
          { failureCount: () => '"failure_count" + 1' },
        );
      }
    } catch {
      // Bookkeeping only; the next send tries again.
    }
    logger.warn(
      { service: 'web-push', subscriptionId, statusCode, removed: gone },
      gone ? 'Push subscription expired and was removed' : 'Push send failed',
    );
  }
}

export const webPushService = new WebPushService();
