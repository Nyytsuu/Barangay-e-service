import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, type Context } from '../context.ts';
import { ApiError, id, now, parse, routeSchema } from '../lib.ts';
import { authenticate, hashPassword, publicUser, verifyPassword, type UserRow } from '../security.ts';

export const passwordSchema = z.string().min(12).max(128)
  .refine(value => !/^\s+$/.test(value), 'Password cannot contain only whitespace.');
export const emailSchema = z.string().trim().email().max(254).toLowerCase();
export const fullNameSchema = z.string().trim().min(2).max(150);
export const phoneSchema = z.string().trim().regex(/^\+?[0-9 ()-]{7,25}$/)
  .refine(value => {
    const digits = value.replace(/\D/g, '').length;
    return digits >= 7 && digits <= 15;
  }, 'Phone numbers must contain 7 to 15 digits.').nullable();
export const addressSchema = z.string().trim().min(5).max(500);

const registerSchema = z.object({
  email: emailSchema, password: passwordSchema, fullName: fullNameSchema,
  address: addressSchema, phone: phoneSchema.optional(),
}).strict();
const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict();
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128), newPassword: passwordSchema,
}).strict();
// A fixed, deliberately unmatchable stored value makes unknown-account checks do the same scrypt work.
const DUMMY_HASH = `scrypt$32768$8$1$${'0'.repeat(32)}$${'0'.repeat(128)}`;

export function registerAuthRoutes(app: FastifyInstance, ctx: Context): void {
  const auth = authenticate(ctx);

  app.post('/api/v1/auth/register', {
    schema: routeSchema('Authentication', 'Register a resident account', { body: registerSchema, public: true }),
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const body = parse(registerSchema, request.body);
    const passwordHash = await hashPassword(body.password);
    const userId = id();
    const timestamp = now();
    const user = ctx.db.transaction(() => {
      if (ctx.db.get('SELECT id FROM users WHERE email = ?', body.email)) {
        throw new ApiError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
      }
      ctx.db.run(`INSERT INTO users
        (id, email, password_hash, full_name, phone, address, role, is_active, verified_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'resident', 1, NULL, ?, ?)`,
      userId, body.email, passwordHash, body.fullName, body.phone ?? null, body.address, timestamp, timestamp);
      audit(ctx, userId, 'account.registered', 'user', userId);
      return ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', userId)!;
    });
    return reply.code(201).send({ data: publicUser(user) });
  });

  app.post('/api/v1/auth/login', {
    schema: routeSchema('Authentication', 'Log in and create a revocable JWT session', { body: loginSchema, public: true }),
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request) => {
    const body = parse(loginSchema, request.body);
    const user = ctx.db.get<UserRow>('SELECT * FROM users WHERE email = ?', body.email);
    const valid = await verifyPassword(body.password, user?.password_hash ?? DUMMY_HASH);
    if (!valid || !user || user.is_active !== 1) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.');
    }
    const sessionId = id();
    const timestamp = now();
    const expiresAt = new Date(Date.now() + ctx.config.jwtTtlSeconds * 1000).toISOString();
    // Recheck after the asynchronous password operation to prevent a concurrent disable/reset from creating a session.
    const currentUser = ctx.db.transaction(() => {
      const current = ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', user.id);
      if (!current || current.is_active !== 1 || current.password_hash !== user.password_hash) {
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.');
      }
      ctx.db.run('DELETE FROM sessions WHERE expires_at <= ?', timestamp);
      ctx.db.run('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
        sessionId, user.id, expiresAt, timestamp);
      audit(ctx, user.id, 'account.login', 'user', user.id);
      return current;
    });
    const accessToken = app.jwt.sign({ sub: user.id, jti: sessionId }, { expiresIn: ctx.config.jwtTtlSeconds });
    return { data: { accessToken, tokenType: 'Bearer', expiresIn: ctx.config.jwtTtlSeconds, user: publicUser(currentUser) } };
  });

  app.post('/api/v1/auth/logout', {
    preHandler: auth,
    schema: routeSchema('Authentication', 'Revoke the current session', {}),
  }, async (request, reply) => {
    ctx.db.transaction(() => {
      ctx.db.run('DELETE FROM sessions WHERE id = ? AND user_id = ?', request.actor.sessionId, request.actor.id);
      audit(ctx, request.actor.id, 'account.logout', 'user', request.actor.id);
    });
    return reply.code(204).send();
  });

  app.get('/api/v1/auth/me', {
    preHandler: auth,
    schema: routeSchema('Authentication', 'Get the signed-in account', {}),
  }, async (request) => {
    const { sessionId: _sessionId, ...user } = request.actor;
    return { data: user };
  });

  app.post('/api/v1/auth/change-password', {
    preHandler: auth,
    schema: routeSchema('Authentication', 'Change password and revoke all sessions', { body: changePasswordSchema }),
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
  }, async (request) => {
    const body = parse(changePasswordSchema, request.body);
    const user = ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', request.actor.id)!;
    if (!await verifyPassword(body.currentPassword, user.password_hash)) {
      throw new ApiError(400, 'INCORRECT_PASSWORD', 'The current password is incorrect.');
    }
    if (body.currentPassword === body.newPassword) {
      throw new ApiError(400, 'UNCHANGED_PASSWORD', 'Choose a password different from the current password.');
    }
    const passwordHash = await hashPassword(body.newPassword);
    await auth(request);
    ctx.db.transaction(() => {
      const current = ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', user.id)!;
      if (current.password_hash !== user.password_hash) {
        throw new ApiError(409, 'PASSWORD_CHANGED', 'Your password was changed. Log in again.');
      }
      ctx.db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', passwordHash, now(), user.id);
      ctx.db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
      audit(ctx, user.id, 'account.password_changed', 'user', user.id);
    });
    return { data: { message: 'Password changed. Log in again with the new password.' } };
  });
}
