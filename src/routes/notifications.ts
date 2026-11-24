import type { FastifyInstance } from 'fastify';
import { randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { audit, type Context } from '../context.ts';
import { ApiError, id, now, pageResult, paginationSchema, parse, routeSchema } from '../lib.ts';
import { authenticate } from '../security.ts';
import { channelAvailable, contactDestination, enqueueDelivery, notificationPreferences, verificationDigest } from '../delivery.ts';

const listSchema = paginationSchema.extend({ status: z.enum(['unread', 'read']).optional() });
const identifierSchema = z.object({ id: z.uuid() }).strict();
const preferencesSchema = z.object({ email: z.boolean().optional(), sms: z.boolean().optional() }).strict()
  .refine(value => value.email !== undefined || value.sms !== undefined, 'Choose at least one channel.');
const verificationSchema = z.object({ channel: z.enum(['email', 'sms']) }).strict();
const confirmSchema = z.object({ challengeId: z.uuid(), code: z.string().regex(/^\d{6}$/) }).strict();
const deliveryListSchema = paginationSchema.extend({ status: z.enum(['queued', 'processing', 'accepted', 'failed', 'unknown', 'cancelled']).optional() });

function notification(row: Record<string, any>) {
  return {
    id: row.id,
    requestId: row.request_id,
    message: row.message,
    status: row.delivery_status,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

export function registerNotificationRoutes(app: FastifyInstance, ctx: Context) {
  app.get('/api/v1/notifications/preferences', {
    preHandler: authenticate(ctx), schema: routeSchema('Notifications', 'Read your email and SMS preferences'),
  }, async request => ({ data: notificationPreferences(ctx, request.actor!.id) }));

  app.patch('/api/v1/notifications/preferences', {
    preHandler: authenticate(ctx), schema: routeSchema('Notifications', 'Choose verified notification channels', { body: preferencesSchema }),
  }, async request => {
    const input = parse(preferencesSchema, request.body);
    const userId = request.actor!.id;
    return ctx.db.transaction(() => {
      const current = notificationPreferences(ctx, userId);
      for (const channel of ['email', 'sms'] as const) {
        if (input[channel] === undefined) continue;
        if (input[channel] && !current[channel].available) throw new ApiError(409, 'CHANNEL_UNAVAILABLE', 'This notification channel is not configured.');
        if (input[channel] && !current[channel].verified) throw new ApiError(409, 'CONTACT_UNVERIFIED', 'Verify your current contact before enabling notifications.');
        ctx.db.run('UPDATE notification_contacts SET enabled=? WHERE user_id=? AND channel=?', Number(input[channel]), userId, channel);
        if (!input[channel]) ctx.db.run(`UPDATE notification_deliveries SET status='cancelled',error_code='notifications_disabled',body_encrypted=NULL,updated_at=?
          WHERE user_id=? AND channel=? AND notification_id IS NOT NULL AND status='queued'`, now(), userId, channel);
      }
      audit(ctx, userId, 'notification.preferences.updated', 'user', userId, input);
      return { data: notificationPreferences(ctx, userId) };
    });
  });

  app.post('/api/v1/notifications/verification', {
    preHandler: authenticate(ctx), config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
    schema: routeSchema('Notifications', 'Send a code to your current email or phone', { body: verificationSchema }),
  }, async (request, reply) => {
    const { channel } = parse(verificationSchema, request.body);
    const userId = request.actor!.id;
    if (!channelAvailable(ctx, channel)) throw new ApiError(409, 'CHANNEL_UNAVAILABLE', 'This notification channel is not configured.');
    const data = ctx.db.transaction(() => {
      const user = ctx.db.get('SELECT email,phone FROM users WHERE id=?', userId)!;
      const destination = contactDestination(user, channel);
      if (!destination) throw new ApiError(400, 'CONTACT_INVALID', 'Set a valid contact on your profile. SMS requires an international number beginning with +.');
      const timestamp = now();
      const dayStart = new Date(Date.now() - 86_400_000).toISOString();
      const recent = ctx.db.get(`SELECT COUNT(*) AS count, MAX(created_at) AS latest FROM contact_challenges
        WHERE user_id=? AND channel=? AND created_at>?`, userId, channel, dayStart)!;
      const destinationCount = ctx.db.get(`SELECT COUNT(*) AS count FROM contact_challenges WHERE channel=? AND destination=? AND created_at>?`, channel, destination, dayStart)!.count;
      if (recent.count >= 5 || destinationCount >= 5 || (recent.latest && recent.latest > new Date(Date.now() - 60_000).toISOString())) {
        throw new ApiError(429, 'VERIFICATION_LIMIT', 'Wait before requesting another code. At most five codes may be requested per contact in 24 hours.');
      }
      ctx.db.run('UPDATE contact_challenges SET consumed_at=? WHERE user_id=? AND channel=? AND consumed_at IS NULL', timestamp, userId, channel);
      ctx.db.run(`UPDATE notification_deliveries SET status='cancelled',error_code='verification_replaced',body_encrypted=NULL,updated_at=?
        WHERE user_id=? AND channel=? AND challenge_id IS NOT NULL AND status='queued'`, timestamp, userId, channel);
      const challengeId = id();
      const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
      const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
      ctx.db.run(`INSERT INTO contact_challenges(id,user_id,channel,destination,code_hash,expires_at,created_at) VALUES (?,?,?,?,?,?,?)`,
        challengeId, userId, channel, destination, verificationDigest(ctx, challengeId, code), expiresAt, timestamp);
      enqueueDelivery(ctx, { userId, challengeId, channel, destination, subject: 'Verify your Barangay E-Service contact',
        body: `Your Barangay E-Service verification code is ${code}. It expires in 15 minutes. Do not share this code.` });
      audit(ctx, userId, 'notification.verification.requested', 'contact_challenge', challengeId, { channel });
      return { challengeId, expiresAt };
    });
    return reply.code(201).send({ data });
  });

  app.post('/api/v1/notifications/verification/confirm', {
    preHandler: authenticate(ctx), config: { rateLimit: { max: 15, timeWindow: '1 minute' } },
    schema: routeSchema('Notifications', 'Confirm a contact verification code', { body: confirmSchema }),
  }, async request => {
    const { challengeId, code } = parse(confirmSchema, request.body);
    const userId = request.actor!.id;
    // Return an error after committing the failed attempt, so guesses cannot be rolled back.
    const verified = ctx.db.transaction(() => {
      const challenge = ctx.db.get('SELECT * FROM contact_challenges WHERE id=? AND user_id=?', challengeId, userId);
      const user = ctx.db.get('SELECT email,phone FROM users WHERE id=?', userId)!;
      if (!challenge || challenge.consumed_at || challenge.attempts >= 5 || challenge.expires_at <= now() ||
        contactDestination(user, challenge.channel) !== challenge.destination) return false;
      ctx.db.run('UPDATE contact_challenges SET attempts=attempts+1 WHERE id=?', challengeId);
      const expected = Buffer.from(challenge.code_hash, 'hex');
      const supplied = Buffer.from(verificationDigest(ctx, challengeId, code), 'hex');
      if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return false;
      ctx.db.run('UPDATE contact_challenges SET consumed_at=? WHERE id=?', now(), challengeId);
      ctx.db.run(`INSERT INTO notification_contacts(user_id,channel,destination,verified_at,enabled) VALUES (?,?,?,?,0)
        ON CONFLICT(user_id,channel) DO UPDATE SET destination=excluded.destination,verified_at=excluded.verified_at,
        enabled=CASE WHEN notification_contacts.destination=excluded.destination THEN notification_contacts.enabled ELSE 0 END`,
        userId, challenge.channel, challenge.destination, now());
      ctx.db.run(`UPDATE notification_deliveries SET status='cancelled',error_code='verification_completed',body_encrypted=NULL,updated_at=?
        WHERE challenge_id=? AND status='queued'`, now(), challengeId);
      audit(ctx, userId, 'notification.contact.verified', 'user', userId, { channel: challenge.channel });
      return true;
    });
    if (!verified) throw new ApiError(400, 'VERIFICATION_INVALID', 'The code is incorrect, expired, or no longer usable.');
    return { data: notificationPreferences(ctx, userId) };
  });

  app.get('/api/v1/notifications/deliveries', {
    preHandler: authenticate(ctx), schema: routeSchema('Notifications', 'List your external notification attempts', { querystring: deliveryListSchema }),
  }, async request => {
    const query = parse(deliveryListSchema, request.query);
    let where = 'WHERE user_id=?';
    const parameters: (string | number)[] = [request.actor!.id];
    if (query.status) { where += ' AND status=?'; parameters.push(query.status); }
    const total = ctx.db.get(`SELECT COUNT(*) AS count FROM notification_deliveries ${where}`, ...parameters)!.count;
    const rows = ctx.db.all(`SELECT id,notification_id,channel,status,attempts,provider_id,error_code,created_at,updated_at,next_attempt_at
      FROM notification_deliveries ${where} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`, ...parameters, query.limit, (query.page - 1) * query.limit);
    return pageResult(rows.map(row => ({ id: row.id, notificationId: row.notification_id, channel: row.channel,
      status: row.status, attempts: row.attempts, providerId: row.provider_id, errorCode: row.error_code,
      createdAt: row.created_at, updatedAt: row.updated_at, nextAttemptAt: row.status === 'queued' ? row.next_attempt_at : null })), total, query.page, query.limit);
  });

  app.get('/api/v1/notifications', {
    preHandler: authenticate(ctx),
    schema: routeSchema('Notifications', 'List your notifications', { querystring: listSchema }),
  }, async (request) => {
    const query = parse(listSchema, request.query);
    const parameters: (string | number)[] = [request.actor!.id];
    let where = 'WHERE user_id = ?';
    if (query.status) {
      where += ' AND delivery_status = ?';
      parameters.push(query.status);
    }
    const total = ctx.db.get(`SELECT COUNT(*) AS count FROM notifications ${where}`, ...parameters)!.count;
    const rows = ctx.db.all(`SELECT * FROM notifications ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      ...parameters, query.limit, (query.page - 1) * query.limit);
    const unreadCount = ctx.db.get(
      "SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND delivery_status = 'unread'",
      request.actor!.id,
    )!.count;
    return { ...pageResult(rows.map(notification), total, query.page, query.limit), unreadCount };
  });

  app.patch('/api/v1/notifications/:id/read', {
    preHandler: authenticate(ctx),
    schema: routeSchema('Notifications', 'Mark your notification as read', { params: identifierSchema }),
  }, async (request) => {
    const { id: notificationId } = parse(identifierSchema, request.params);
    const row = ctx.db.transaction(() => {
      const existing = ctx.db.get('SELECT * FROM notifications WHERE id = ? AND user_id = ?',
        notificationId, request.actor!.id);
      if (!existing) throw new ApiError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
      ctx.db.run(`UPDATE notifications SET delivery_status = 'read', read_at = COALESCE(read_at, ?)
        WHERE id = ? AND user_id = ?`, now(), notificationId, request.actor!.id);
      return ctx.db.get('SELECT * FROM notifications WHERE id = ? AND user_id = ?', notificationId, request.actor!.id)!;
    });
    return { data: notification(row) };
  });
}
