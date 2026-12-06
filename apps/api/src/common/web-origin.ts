import { env } from '../config/env.js';

const PRIVATE_IPV4 =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function originOf(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

// Outside production the app is opened as localhost, as the PC's LAN address (which changes with
// the network) and from phones on the same Wi-Fi, over http or https (WEB_HTTPS_CERT), so any of
// those on the web port is accepted, as is the address the request itself was sent to (the web
// server's proxy keeps the Host header). Production only accepts WEB_ORIGIN.
export function isAllowedWebOrigin(origin: string | undefined, host?: string): boolean {
  if (!origin) return true;
  const configured = originOf(env.WEB_ORIGIN);
  if (origin === env.WEB_ORIGIN || (configured !== null && origin === configured)) return true;
  if (env.NODE_ENV === 'production' || configured === null) return false;
  try {
    const url = new URL(origin);
    const web = new URL(configured);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (host && url.host === host.toLowerCase()) return true;
    if (url.port !== web.port) return false;
    return (
      url.hostname === web.hostname ||
      LOOPBACK_HOSTS.has(url.hostname) ||
      PRIVATE_IPV4.test(url.hostname)
    );
  } catch {
    return false;
  }
}

export function webOriginCors(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
): void {
  callback(null, isAllowedWebOrigin(origin));
}
