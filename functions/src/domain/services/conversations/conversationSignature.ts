import { createHmac, timingSafeEqual } from 'node:crypto';

/** `X-Hub-Signature-256: sha256=<hex>`, sobre o corpo CRU: o JSON relido já não tem os mesmos bytes. */
export const isValidHubSignature = (appSecret: string, header: string, rawBody: Buffer): boolean => {
  if (!appSecret || !/^sha256=[0-9a-f]{64}$/i.test(header)) return false;
  return timingSafeEqual(Buffer.from(header.slice(7), 'hex'), createHmac('sha256', appSecret).update(rawBody).digest());
};

export const isSameToken = (expected: string, received: string): boolean => {
  const [left, right] = [Buffer.from(expected, 'utf8'), Buffer.from(received, 'utf8')];
  return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
};
