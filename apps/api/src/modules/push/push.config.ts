import webpush from 'web-push';
import { env } from '../../config/env.js';
import { logger } from '../../common/logging/logger.js';

export function isPushConfigured(): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT);
}

export function getVapidPublicKey(): string | null {
  return isPushConfigured() ? env.VAPID_PUBLIC_KEY! : null;
}

/**
 * Hands the VAPID details to web-push, which rejects malformed keys, so a bad configuration
 * stops the server at boot. Without keys (development and test only) push stays disabled.
 */
export function initPushConfig(): void {
  if (!isPushConfigured()) {
    logger.info('Web Push disabled: VAPID keys are not configured');
    return;
  }
  webpush.setVapidDetails(env.VAPID_SUBJECT!, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!);
}
