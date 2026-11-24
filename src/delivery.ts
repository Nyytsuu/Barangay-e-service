import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import type { Context } from './context.ts';
import { id, now } from './lib.ts';
import { sendMessage, type Channel, type SendInput, type SendResult } from './delivery-provider.ts';

export function channelAvailable(ctx: Context, channel: Channel): boolean {
  return channel === 'email' ? ctx.config.delivery.emailEnabled : ctx.config.delivery.smsEnabled;
}

export function contactDestination(user: Record<string, any>, channel: Channel): string | null {
  if (channel === 'email') return typeof user.email === 'string' ? user.email.trim().toLowerCase() : null;
  const phone = typeof user.phone === 'string' ? user.phone.replace(/[ ()-]/g, '') : '';
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

export function notificationPreferences(ctx: Context, userId: string) {
  const user = ctx.db.get('SELECT email,phone FROM users WHERE id=?', userId)!;
  const preference = (channel: Channel) => {
    const destination = contactDestination(user, channel);
    const contact = ctx.db.get('SELECT * FROM notification_contacts WHERE user_id=? AND channel=?', userId, channel);
    const verified = Boolean(destination && contact?.destination === destination);
    return { available: channelAvailable(ctx, channel), destination, verified, enabled: verified && contact?.enabled === 1 };
  };
  return { email: preference('email'), sms: preference('sms') };
}

function encryptionKey(ctx: Context) {
  return createHash('sha256').update('barangay-notification-payload:v1:').update(ctx.config.jwtSecret).digest();
}

export function encryptDeliveryBody(ctx: Context, deliveryId: string, body: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(ctx), iv);
  cipher.setAAD(Buffer.from(deliveryId));
  const encrypted = Buffer.concat([cipher.update(body, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

function decryptDeliveryBody(ctx: Context, deliveryId: string, payload: string): string {
  const bytes = Buffer.from(payload, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(ctx), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(deliveryId));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}

export function verificationDigest(ctx: Context, challengeId: string, code: string): string {
  return createHmac('sha256', ctx.config.jwtSecret).update(`contact-verification:${challengeId}:${code}`).digest('hex');
}

export function enqueueDelivery(ctx: Context, input: {
  userId: string; notificationId?: string; challengeId?: string; channel: Channel; destination: string; subject: string; body: string;
}) {
  const deliveryId = id();
  const timestamp = now();
  ctx.db.run(`INSERT INTO notification_deliveries
    (id,user_id,notification_id,challenge_id,channel,destination,subject,body_encrypted,next_attempt_at,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, deliveryId, input.userId, input.notificationId ?? null, input.challengeId ?? null,
    input.channel, input.destination, input.subject, encryptDeliveryBody(ctx, deliveryId, input.body), timestamp, timestamp, timestamp);
}

/** Called in the same transaction as the in-app notification and request update. */
export function enqueueNotification(ctx: Context, notificationId: string, userId: string) {
  const user = ctx.db.get('SELECT email,phone,is_active FROM users WHERE id=?', userId);
  if (!user?.is_active) return;
  for (const channel of ['email', 'sms'] as const) {
    if (!channelAvailable(ctx, channel)) continue;
    const destination = contactDestination(user, channel);
    const contact = ctx.db.get('SELECT * FROM notification_contacts WHERE user_id=? AND channel=?', userId, channel);
    if (!destination || contact?.destination !== destination || contact.enabled !== 1) continue;
    enqueueDelivery(ctx, { userId, notificationId, channel, destination, subject: 'Barangay E-Service update',
      body: 'You have a new update in Barangay E-Service. Sign in to view it.' });
  }
}

function ineligibleReason(ctx: Context, row: Record<string, any>): string | null {
  const user = ctx.db.get('SELECT email,phone,is_active FROM users WHERE id=?', row.user_id);
  if (!user?.is_active) return 'account_disabled';
  if (contactDestination(user, row.channel) !== row.destination) return 'contact_changed';
  if (row.challenge_id) {
    const challenge = ctx.db.get('SELECT * FROM contact_challenges WHERE id=?', row.challenge_id);
    if (!challenge || challenge.consumed_at || challenge.attempts >= 5 || challenge.expires_at <= now()) return 'verification_expired';
  } else {
    const contact = ctx.db.get('SELECT * FROM notification_contacts WHERE user_id=? AND channel=?', row.user_id, row.channel);
    if (contact?.destination !== row.destination || contact?.enabled !== 1) return 'notifications_disabled';
  }
  return null;
}

export type DeliverySender = (config: Context['config'], input: SendInput) => Promise<SendResult>;
interface DeliveryRow extends Record<string, any> {
  id: string; user_id: string; channel: Channel; destination: string; subject: string; body_encrypted: string;
  notification_id: string | null; challenge_id: string | null; attempts: number;
}

/** Claims one job atomically. A provider call always runs outside the database transaction. */
export async function processNextDelivery(ctx: Context, sender: DeliverySender = sendMessage): Promise<boolean> {
  const job = ctx.db.transaction(() => {
    // A crashed process may have sent the message. Do not risk a duplicate by automatically resending it.
    ctx.db.run(`UPDATE notification_deliveries SET status='unknown',error_code='worker_interrupted',body_encrypted=NULL,updated_at=?
      WHERE status='processing' AND locked_at <= ?`, now(), new Date(Date.now() - 60_000).toISOString());
    const row = ctx.db.get<DeliveryRow>(`SELECT * FROM notification_deliveries WHERE status='queued' AND next_attempt_at <= ?
      AND ((channel='email' AND ?=1) OR (channel='sms' AND ?=1)) ORDER BY next_attempt_at,created_at,id LIMIT 1`,
      now(), Number(ctx.config.delivery.emailEnabled), Number(ctx.config.delivery.smsEnabled));
    if (!row) return null;
    const reason = ineligibleReason(ctx, row);
    if (reason) {
      ctx.db.run("UPDATE notification_deliveries SET status='cancelled',error_code=?,body_encrypted=NULL,updated_at=? WHERE id=?", reason, now(), row.id);
      return { cancelled: true as const };
    }
    ctx.db.run("UPDATE notification_deliveries SET status='processing',attempts=attempts+1,locked_at=?,updated_at=? WHERE id=?", now(), now(), row.id);
    return { cancelled: false as const, row: { ...row, attempts: row.attempts + 1 } };
  });
  if (!job) return false;
  if (job.cancelled) return true;
  const row = job.row;
  let body: string;
  try { body = decryptDeliveryBody(ctx, row.id, row.body_encrypted); }
  catch {
    ctx.db.run("UPDATE notification_deliveries SET status='failed',error_code='payload_unreadable',body_encrypted=NULL,updated_at=? WHERE id=? AND status='processing'", now(), row.id);
    return true;
  }
  let result: SendResult;
  try { result = await sender(ctx.config, { id: row.id, channel: row.channel, destination: row.destination, subject: row.subject, body }); }
  catch { result = { status: 'unknown', errorCode: 'provider_network_error' }; }
  const timestamp = now();
  if (result.status === 'accepted') {
    ctx.db.run(`UPDATE notification_deliveries SET status='accepted',provider_id=?,error_code=NULL,body_encrypted=NULL,updated_at=?
      WHERE id=? AND status='processing'`, result.providerId, timestamp, row.id);
  } else if (result.status === 'retry' && row.attempts < ctx.config.delivery.maxAttempts) {
    const delay = Math.max(30 * 2 ** (row.attempts - 1), Math.min(3600, result.retryAfterSeconds ?? 0));
    ctx.db.run(`UPDATE notification_deliveries SET status='queued',error_code=?,next_attempt_at=?,locked_at=NULL,updated_at=?
      WHERE id=? AND status='processing'`, result.errorCode, new Date(Date.now() + delay * 1000).toISOString(), timestamp, row.id);
  } else {
    ctx.db.run(`UPDATE notification_deliveries SET status=?,error_code=?,body_encrypted=NULL,updated_at=? WHERE id=? AND status='processing'`,
      result.status === 'retry' ? 'failed' : result.status, result.status === 'retry' ? 'retry_limit_reached' : result.errorCode, timestamp, row.id);
  }
  return true;
}

export function startDeliveryWorker(ctx: Context, onError: () => void, sender: DeliverySender = sendMessage): () => Promise<void> {
  let stopped = false;
  let active: Promise<void> | undefined;
  const tick = () => {
    if (active || stopped) return;
    active = (async () => {
      try {
        for (let count = 0; count < 10 && !stopped; count++) {
          if (!await processNextDelivery(ctx, sender)) break;
        }
      } catch { onError(); }
    })().finally(() => { active = undefined; });
  };
  const timer = setInterval(tick, ctx.config.delivery.pollIntervalMs);
  timer.unref();
  tick();
  return async () => { stopped = true; clearInterval(timer); await active; };
}
