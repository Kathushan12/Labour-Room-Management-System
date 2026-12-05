import { z } from 'zod';

// Push services only accept HTTPS endpoints; 2048 leaves room for every major browser's URL.
const pushEndpointSchema = z
  .string()
  .max(2048, 'Push endpoint is too long')
  .url('Push endpoint must be a URL')
  .refine((value) => value.startsWith('https://'), 'Push endpoint must use HTTPS');

// Browsers send base64url without padding: 65-byte P-256 key and 16-byte auth secret.
export const pushSubscriptionSchema = z
  .object({
    endpoint: pushEndpointSchema,
    expirationTime: z.number().nullable().optional(),
    keys: z
      .object({
        p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}=?$/, 'Invalid p256dh public key'),
        auth: z.string().regex(/^[A-Za-z0-9_-]{22}(==)?$/, 'Invalid auth secret'),
      })
      .strict(),
  })
  .strict();

export const pushUnsubscribeSchema = z.object({ endpoint: pushEndpointSchema }).strict();

export type PushSubscriptionRequest = z.infer<typeof pushSubscriptionSchema>;
export type PushUnsubscribeRequest = z.infer<typeof pushUnsubscribeSchema>;

export interface VapidPublicKeyResponse {
  enabled: boolean;
  publicKey: string | null;
}

export interface PushSubscriptionDto {
  id: string;
  createdAt: string;
  lastSuccessAt: string | null;
}

export interface PushUnsubscribeResponse {
  removed: boolean;
}
