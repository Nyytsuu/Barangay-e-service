import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { Db } from '../src/db.ts';
import { hashPassword, verifyPassword, type Role } from '../src/security.ts';

const password = 'A-long-test-password!';
const fixtureHash = hashPassword(password);

async function fixture() {
  const config = readConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', JWT_SECRET: 'test-secret-for-authentication-'.repeat(3) });
  const db = new Db(':memory:');
  const ids = { resident: randomUUID(), otherResident: randomUUID(), staff: randomUUID(), admin: randomUUID() };
  const hash = await fixtureHash;
  for (const [name, userId] of Object.entries(ids)) {
    const role: Role = name === 'otherResident' ? 'resident' : name as Role;
    const timestamp = new Date().toISOString();
    db.run(`INSERT INTO users (id,email,password_hash,full_name,address,role,is_active,created_at,updated_at)
      VALUES (?,?,?,?,?,?,1,?,?)`, userId, `${name.toLowerCase()}@example.test`, hash, name,
    `${name} Street, Barangay Uno`, role, timestamp, timestamp);
  }
  const app = await buildApp({ config, db, logger: false, rateLimit: false });
  async function login(name: keyof typeof ids, loginPassword = password) {
    const response = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: `${name.toLowerCase()}@example.test`, password: loginPassword } });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().data.accessToken as string;
  }
  return { app, db, ids, login };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

test('password hashes use unique salts and verify only the correct password', async () => {
  const first = await fixtureHash;
  const second = await hashPassword(password);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword('incorrect-password', first), false);
  assert.equal(await verifyPassword(password, 'malformed-hash'), false);
});

test('registration cannot grant elevated roles and never returns stored secrets', async () => {
  const { app, db } = await fixture();
  try {
    const input = { email: 'new@example.test', password, fullName: 'New Resident', address: '12 Main Street' };
    const forbidden = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { ...input, role: 'admin' } });
    assert.equal(forbidden.statusCode, 400, forbidden.body);
    assert.equal(db.get('SELECT id FROM users WHERE email = ?', input.email), undefined);
    const registered = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: input });
    assert.equal(registered.statusCode, 201, registered.body);
    assert.equal(registered.json().data.role, 'resident');
    assert.equal(registered.json().data.verifiedAt, null);
    assert.equal(registered.body.includes('password'), false);
    const stored = db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE email = ?', input.email)!;
    assert.notEqual(stored.password_hash, password);
    assert.equal(await verifyPassword(password, stored.password_hash), true);
    const duplicate = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { ...input, email: 'NEW@example.test' } });
    assert.equal(duplicate.statusCode, 409, duplicate.body);
  } finally { await app.close(); }
});

test('residents cannot access the user directory or another account', async () => {
  const { app, ids, login } = await fixture();
  try {
    assert.equal((await app.inject({ url: '/api/v1/users' })).statusCode, 401);
    const token = await login('resident');
    assert.equal((await app.inject({ url: '/api/v1/users', headers: bearer(token) })).statusCode, 403);
    assert.equal((await app.inject({ url: `/api/v1/users/${ids.otherResident}`, headers: bearer(token) })).statusCode, 403);
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/v1/residents/me', headers: bearer(token), payload: { role: 'admin' } })).statusCode, 400);
    const profile = await app.inject({ url: '/api/v1/residents/me', headers: bearer(token) });
    assert.equal(profile.statusCode, 200);
    assert.equal(profile.json().data.id, ids.resident);
  } finally { await app.close(); }
});

test('logout and account disabling immediately revoke existing access tokens', async () => {
  const { app, ids, login } = await fixture();
  try {
    const residentToken = await login('resident');
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: bearer(residentToken) })).statusCode, 204);
    assert.equal((await app.inject({ url: '/api/v1/auth/me', headers: bearer(residentToken) })).statusCode, 401);
    const freshToken = await login('resident');
    const adminToken = await login('admin');
    const disabled = await app.inject({ method: 'DELETE', url: `/api/v1/users/${ids.resident}`, headers: bearer(adminToken) });
    assert.equal(disabled.statusCode, 204, disabled.body);
    assert.equal((await app.inject({ url: '/api/v1/auth/me', headers: bearer(freshToken) })).statusCode, 401);
    const attempt = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'resident@example.test', password } });
    assert.equal(attempt.statusCode, 401);
  } finally { await app.close(); }
});

test('password changes verify current credentials and revoke every session', async () => {
  const { app, login } = await fixture();
  try {
    const first = await login('resident');
    const second = await login('resident');
    const nextPassword = 'A-different-new-password!';
    const wrong = await app.inject({ method: 'POST', url: '/api/v1/auth/change-password', headers: bearer(first), payload: { currentPassword: 'wrong-current-password', newPassword: nextPassword } });
    assert.equal(wrong.statusCode, 400, wrong.body);
    assert.equal((await app.inject({ url: '/api/v1/auth/me', headers: bearer(first) })).statusCode, 200);
    const changed = await app.inject({ method: 'POST', url: '/api/v1/auth/change-password', headers: bearer(first), payload: { currentPassword: password, newPassword: nextPassword } });
    assert.equal(changed.statusCode, 200, changed.body);
    for (const token of [first, second]) assert.equal((await app.inject({ url: '/api/v1/auth/me', headers: bearer(token) })).statusCode, 401);
    const oldLogin = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'resident@example.test', password } });
    assert.equal(oldLogin.statusCode, 401);
    assert.ok(await login('resident', nextPassword));
  } finally { await app.close(); }
});

test('last administrator cannot be disabled or demoted; role changes revoke sessions', async () => {
  const { app, ids, login } = await fixture();
  try {
    const adminToken = await login('admin');
    const staffToken = await login('staff');
    const demotion = await app.inject({ method: 'PATCH', url: `/api/v1/users/${ids.admin}`, headers: bearer(adminToken), payload: { role: 'staff' } });
    assert.equal(demotion.statusCode, 409, demotion.body);
    const disabled = await app.inject({ method: 'DELETE', url: `/api/v1/users/${ids.admin}`, headers: bearer(adminToken) });
    assert.equal(disabled.statusCode, 409, disabled.body);
    const changed = await app.inject({ method: 'PATCH', url: `/api/v1/users/${ids.staff}`, headers: bearer(adminToken), payload: { role: 'resident' } });
    assert.equal(changed.statusCode, 200, changed.body);
    assert.equal((await app.inject({ url: '/api/v1/auth/me', headers: bearer(staffToken) })).statusCode, 401);
    assert.equal((await app.inject({ url: '/api/v1/auth/me', headers: bearer(adminToken) })).statusCode, 200);
  } finally { await app.close(); }
});

test('staff verification cannot be self-granted and changing identity resets it', async () => {
  const { app, ids, login } = await fixture();
  try {
    const residentToken = await login('resident');
    const staffToken = await login('staff');
    const url = `/api/v1/users/${ids.resident}/verification`;
    const denied = await app.inject({ method: 'PATCH', url, headers: bearer(residentToken), payload: { verified: true } });
    assert.equal(denied.statusCode, 403, denied.body);
    const verified = await app.inject({ method: 'PATCH', url, headers: bearer(staffToken), payload: { verified: true } });
    assert.equal(verified.statusCode, 200, verified.body);
    assert.ok(verified.json().data.verifiedAt);
    const edited = await app.inject({ method: 'PATCH', url: '/api/v1/residents/me', headers: bearer(residentToken), payload: { address: '99 Updated Street' } });
    assert.equal(edited.statusCode, 200, edited.body);
    assert.equal(edited.json().data.verifiedAt, null);
  } finally { await app.close(); }
});

test('signed tokens with the wrong issuer or expired tokens cannot use live sessions', async () => {
  const { app, db, ids, login } = await fixture();
  try {
    await login('resident');
    const session = db.get<{ id: string }>('SELECT id FROM sessions WHERE user_id = ?', ids.resident)!;
    const claims = { sub: ids.resident, jti: session.id };
    const wrongIssuer = app.jwt.sign(claims, { iss: 'some-other-service', expiresIn: 3600 });
    const expired = app.jwt.sign(claims, { expiresIn: -1 });
    for (const token of [wrongIssuer, expired]) {
      const response = await app.inject({ url: '/api/v1/auth/me', headers: bearer(token) });
      assert.equal(response.statusCode, 401, response.body);
    }
  } finally { await app.close(); }
});
