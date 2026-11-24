import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type {} from '@fastify/jwt';
import type { Context } from './context.ts';
import { ApiError, now } from './lib.ts';

export type Role = 'resident' | 'staff' | 'admin';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  phone: string | null;
  address: string;
  role: Role;
  is_active: number;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Actor {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  address: string;
  role: Role;
  isActive: boolean;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest { actor: Actor; }
}

export function publicUser(row: UserRow): Omit<Actor, 'sessionId'> {
  return {
    id: row.id, email: row.email, fullName: row.full_name, phone: row.phone,
    address: row.address, role: row.role, isActive: row.is_active === 1,
    verifiedAt: row.verified_at, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export function authenticate(ctx: Context) {
  return async (request: FastifyRequest): Promise<void> => {
    let token: { sub: string; jti: string };
    try {
      token = await request.jwtVerify<{ sub: string; jti: string }>();
    } catch {
      throw new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.');
    }
    if (typeof token.sub !== 'string' || typeof token.jti !== 'string') {
      throw new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.');
    }
    const user = ctx.db.get<UserRow>(
      `SELECT u.* FROM users u JOIN sessions s ON s.user_id = u.id
       WHERE u.id = ? AND s.id = ? AND s.expires_at > ? AND u.is_active = 1`,
      token.sub, token.jti, now(),
    );
    if (!user) throw new ApiError(401, 'UNAUTHORIZED', 'Your session has expired or been revoked.');
    request.actor = { ...publicUser(user), sessionId: token.jti };
  };
}

export function requireRoles(ctx: Context, ...roles: Role[]) {
  const auth = authenticate(ctx);
  return async (request: FastifyRequest): Promise<void> => {
    await auth(request);
    if (!roles.includes(request.actor.role)) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have permission for this action.');
    }
  };
}

const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, {
      N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024,
    }, (error, key) => error ? reject(error) : resolve(key));
  });
}

/** A random salt is generated for every password; no reversible credentials are stored. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const parts = encoded.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt' || parts[1] !== String(SCRYPT_N)
    || parts[2] !== String(SCRYPT_R) || parts[3] !== String(SCRYPT_P)
    || !/^[a-f0-9]{32}$/.test(parts[4]) || !/^[a-f0-9]{128}$/.test(parts[5])) return false;
  const expected = Buffer.from(parts[5], 'hex');
  const actual = await derive(password, Buffer.from(parts[4], 'hex'));
  return timingSafeEqual(actual, expected);
}
