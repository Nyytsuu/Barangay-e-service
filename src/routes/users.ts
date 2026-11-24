import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, type Context } from '../context.ts';
import { ApiError, id, now, pageResult, paginationSchema, parse, routeSchema } from '../lib.ts';
import { hashPassword, publicUser, requireRoles, type UserRow } from '../security.ts';
import { addressSchema, emailSchema, fullNameSchema, passwordSchema, phoneSchema } from './auth.ts';

const idParams = z.object({ id: z.string().uuid() }).strict();
const roles = z.enum(['resident', 'staff', 'admin']);
const userQuery = paginationSchema.extend({
  role: roles.optional(), search: z.string().trim().max(100).optional(),
  isActive: z.enum(['true', 'false']).optional(),
}).strict();
const createUserSchema = z.object({
  email: emailSchema, password: passwordSchema, fullName: fullNameSchema,
  phone: phoneSchema.optional(), address: addressSchema.optional(), role: roles,
}).strict();
const updateUserSchema = z.object({
  fullName: fullNameSchema.optional(), email: emailSchema.optional(), phone: phoneSchema.optional(),
  address: addressSchema.optional(), role: roles.optional(), isActive: z.boolean().optional(),
}).strict().refine(value => Object.keys(value).length > 0, 'Provide at least one field.');
const updateProfileSchema = z.object({
  fullName: fullNameSchema.optional(), address: addressSchema.optional(), phone: phoneSchema.optional(),
}).strict().refine(value => Object.keys(value).length > 0, 'Provide at least one field.');
const verificationSchema = z.object({ verified: z.boolean() }).strict();

function findUser(ctx: Context, userId: string): UserRow {
  const user = ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', userId);
  if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'The account was not found.');
  return user;
}

function protectLastAdmin(ctx: Context, user: UserRow, role: string, active: number): void {
  if (user.role === 'admin' && user.is_active === 1 && (role !== 'admin' || active !== 1)) {
    const count = ctx.db.get<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND is_active = 1")!.count;
    if (count <= 1) throw new ApiError(409, 'LAST_ADMIN', 'At least one active administrator must remain.');
  }
}

export function registerUserRoutes(app: FastifyInstance, ctx: Context): void {
  const admin = requireRoles(ctx, 'admin');
  const staff = requireRoles(ctx, 'staff', 'admin');
  const resident = requireRoles(ctx, 'resident');

  app.get('/api/v1/users', {
    preHandler: admin, schema: routeSchema('Users', 'List user accounts', { querystring: userQuery }),
  }, async (request) => {
    const query = parse(userQuery, request.query);
    const clauses: string[] = [];
    const values: (string | number)[] = [];
    if (query.role) { clauses.push('role = ?'); values.push(query.role); }
    if (query.isActive) { clauses.push('is_active = ?'); values.push(query.isActive === 'true' ? 1 : 0); }
    if (query.search) { clauses.push('(full_name LIKE ? OR email LIKE ?)'); values.push(`%${query.search}%`, `%${query.search}%`); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = ctx.db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM users ${where}`, ...values)!.count;
    const rows = ctx.db.all<UserRow>(`SELECT * FROM users ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      ...values, query.limit, (query.page - 1) * query.limit);
    return pageResult(rows.map(publicUser), total, query.page, query.limit);
  });

  app.post('/api/v1/users', {
    preHandler: admin, schema: routeSchema('Users', 'Create an account as administrator', { body: createUserSchema }),
  }, async (request, reply) => {
    const body = parse(createUserSchema, request.body);
    if (body.role === 'resident' && !body.address) throw new ApiError(400, 'ADDRESS_REQUIRED', 'A resident address is required.');
    const passwordHash = await hashPassword(body.password);
    await admin(request);
    const userId = id();
    const timestamp = now();
    const result = ctx.db.transaction(() => {
      if (ctx.db.get('SELECT id FROM users WHERE email = ?', body.email)) throw new ApiError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
      ctx.db.run(`INSERT INTO users
        (id, email, password_hash, full_name, phone, address, role, is_active, verified_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`,
      userId, body.email, passwordHash, body.fullName, body.phone ?? null, body.address ?? '', body.role, timestamp, timestamp);
      audit(ctx, request.actor.id, 'user.created', 'user', userId, { role: body.role });
      return publicUser(findUser(ctx, userId));
    });
    return reply.code(201).send({ data: result });
  });

  app.get('/api/v1/users/:id', {
    preHandler: admin, schema: routeSchema('Users', 'Get an account', { params: idParams }),
  }, async (request) => ({ data: publicUser(findUser(ctx, parse(idParams, request.params).id)) }));

  app.patch('/api/v1/users/:id', {
    preHandler: admin, schema: routeSchema('Users', 'Update account details or access', { params: idParams, body: updateUserSchema }),
  }, async (request) => {
    const userId = parse(idParams, request.params).id;
    const body = parse(updateUserSchema, request.body);
    const result = ctx.db.transaction(() => {
      const user = findUser(ctx, userId);
      const role = body.role ?? user.role;
      const active = body.isActive === undefined ? user.is_active : Number(body.isActive);
      protectLastAdmin(ctx, user, role, active);
      if (body.email && ctx.db.get('SELECT id FROM users WHERE email = ? AND id <> ?', body.email, userId)) {
        throw new ApiError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
      }
      const address = body.address ?? user.address;
      if (role === 'resident' && address.length < 5) throw new ApiError(400, 'ADDRESS_REQUIRED', 'A resident address is required.');
      const identityChanged = (body.fullName !== undefined && body.fullName !== user.full_name)
        || (body.address !== undefined && body.address !== user.address) || role !== user.role;
      ctx.db.run(`UPDATE users SET email = ?, full_name = ?, phone = ?, address = ?, role = ?,
        is_active = ?, verified_at = ?, updated_at = ? WHERE id = ?`,
      body.email ?? user.email, body.fullName ?? user.full_name,
      body.phone === undefined ? user.phone : body.phone, address, role, active,
      identityChanged ? null : user.verified_at, now(), userId);
      if (role !== user.role || active === 0 || (body.email && body.email !== user.email)) {
        ctx.db.run('DELETE FROM sessions WHERE user_id = ?', userId);
      }
      audit(ctx, request.actor.id, 'user.updated', 'user', userId, { changedFields: Object.keys(body) });
      return publicUser(findUser(ctx, userId));
    });
    return { data: result };
  });

  app.delete('/api/v1/users/:id', {
    preHandler: admin, schema: routeSchema('Users', 'Disable an account while preserving records', { params: idParams }),
  }, async (request, reply) => {
    const userId = parse(idParams, request.params).id;
    ctx.db.transaction(() => {
      const user = findUser(ctx, userId);
      protectLastAdmin(ctx, user, user.role, 0);
      ctx.db.run('UPDATE users SET is_active = 0, updated_at = ? WHERE id = ?', now(), userId);
      ctx.db.run('DELETE FROM sessions WHERE user_id = ?', userId);
      audit(ctx, request.actor.id, 'user.disabled', 'user', userId);
    });
    return reply.code(204).send();
  });

  app.patch('/api/v1/users/:id/verification', {
    preHandler: staff, schema: routeSchema('Residents', 'Set resident verification after checking their records', { params: idParams, body: verificationSchema }),
  }, async (request) => {
    const userId = parse(idParams, request.params).id;
    const body = parse(verificationSchema, request.body);
    const result = ctx.db.transaction(() => {
      const user = findUser(ctx, userId);
      if (user.role !== 'resident') throw new ApiError(400, 'NOT_RESIDENT', 'Only resident accounts can be verified.');
      if (!user.is_active) throw new ApiError(409, 'INACTIVE_RESIDENT', 'Enable the resident account before changing verification.');
      const timestamp = now();
      ctx.db.run('UPDATE users SET verified_at = ?, updated_at = ? WHERE id = ?', body.verified ? timestamp : null, timestamp, userId);
      audit(ctx, request.actor.id, body.verified ? 'resident.verified' : 'resident.unverified', 'user', userId);
      return publicUser(findUser(ctx, userId));
    });
    return { data: result };
  });

  app.get('/api/v1/residents', {
    preHandler: staff, schema: routeSchema('Residents', 'Search the resident directory', { querystring: paginationSchema.extend({ search: z.string().trim().max(100).optional() }).strict() }),
  }, async (request) => {
    const query = parse(paginationSchema.extend({ search: z.string().trim().max(100).optional() }).strict(), request.query);
    const search = `%${query.search ?? ''}%`;
    const where = "WHERE role = 'resident' AND (full_name LIKE ? OR email LIKE ?)";
    const total = ctx.db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM users ${where}`, search, search)!.count;
    const rows = ctx.db.all<UserRow>(`SELECT * FROM users ${where} ORDER BY full_name, id LIMIT ? OFFSET ?`, search, search, query.limit, (query.page - 1) * query.limit);
    return pageResult(rows.map(publicUser), total, query.page, query.limit);
  });

  app.get('/api/v1/residents/me', {
    preHandler: resident, schema: routeSchema('Residents', 'Get your resident profile', {}),
  }, async (request) => ({ data: publicUser(findUser(ctx, request.actor.id)) }));

  app.patch('/api/v1/residents/me', {
    preHandler: resident, schema: routeSchema('Residents', 'Update your profile; identity changes require reverification', { body: updateProfileSchema }),
  }, async (request) => {
    const body = parse(updateProfileSchema, request.body);
    const result = ctx.db.transaction(() => {
      const user = findUser(ctx, request.actor.id);
      const identityChanged = (body.fullName !== undefined && body.fullName !== user.full_name)
        || (body.address !== undefined && body.address !== user.address);
      ctx.db.run('UPDATE users SET full_name = ?, address = ?, phone = ?, verified_at = ?, updated_at = ? WHERE id = ?',
        body.fullName ?? user.full_name, body.address ?? user.address, body.phone === undefined ? user.phone : body.phone,
        identityChanged ? null : user.verified_at, now(), user.id);
      audit(ctx, user.id, 'resident.profile_updated', 'user', user.id, { changedFields: Object.keys(body) });
      return publicUser(findUser(ctx, user.id));
    });
    return { data: result };
  });
}
