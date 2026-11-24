import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { Db } from '../src/db.ts';
import { processNextDelivery } from '../src/delivery.ts';
import type { Channel } from '../src/delivery-provider.ts';

async function fixture(enabled = true) {
  const config = readConfig({
    NODE_ENV: 'test', DATABASE_PATH: ':memory:', JWT_SECRET: 'delivery-api-test-signing-secret-'.repeat(3),
    EMAIL_ENABLED: String(enabled), SMS_ENABLED: String(enabled), RESEND_API_KEY: 'test-only-key', EMAIL_FROM: 'updates@example.test',
    TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`, TWILIO_AUTH_TOKEN: 'test-only-token', TWILIO_FROM: '+15005550006',
  });
  const db = new Db(':memory:');
  const ids = { resident: randomUUID(), other: randomUUID() };
  const sessions = { resident: randomUUID(), other: randomUUID() };
  const timestamp = new Date().toISOString();
  for (const name of ['resident', 'other'] as const) {
    db.run(`INSERT INTO users(id,email,password_hash,full_name,phone,address,role,created_at,updated_at)
      VALUES (?,?,?,?,?,?,'resident',?,?)`, ids[name], `${name}@example.test`, 'unused-test-hash', `${name} Resident`,
      name === 'resident' ? '+639171234567' : '+639171234568', '12 Main Street', timestamp, timestamp);
    db.run('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES (?,?,?,?)', sessions[name], ids[name],
      new Date(Date.now() + 3_600_000).toISOString(), timestamp);
  }
  const app = await buildApp({ config, db, logger: false, rateLimit: false });
  const headers = (name: keyof typeof ids = 'resident') => ({
    authorization: `Bearer ${app.jwt.sign({ sub: ids[name], jti: sessions[name] }, { expiresIn: 3600 })}`,
  });
  async function requestCode(channel: Channel) {
    const response = await app.inject({ method: 'POST', url: '/api/v1/notifications/verification', headers: headers(), payload: { channel } });
    assert.equal(response.statusCode, 201, response.body);
    const { challengeId, expiresAt } = response.json().data;
    assert.deepEqual(Object.keys(response.json().data).sort(), ['challengeId', 'expiresAt']);
    assert.ok(Date.parse(expiresAt) > Date.now());
    let code: string | undefined;
    assert.equal(await processNextDelivery({ db, config }, async (_config, input) => {
      assert.equal(input.channel, channel);
      code = input.body.match(/\b\d{6}\b/)?.[0];
      return { status: 'accepted', providerId: 'test-provider-id' };
    }), true);
    assert.match(code!, /^\d{6}$/);
    const stored = db.get('SELECT * FROM contact_challenges WHERE id=?', challengeId)!;
    assert.notEqual(stored.code_hash, code);
    return { challengeId: challengeId as string, code: code! };
  }
  const confirm = (challenge: { challengeId: string; code: string }, name: keyof typeof ids = 'resident') => app.inject({
    method: 'POST', url: '/api/v1/notifications/verification/confirm', headers: headers(name), payload: challenge,
  });
  return { app, db, config, ids, headers, requestCode, confirm };
}

test('email and SMS require verification and explicit optin before request updates are queued', async () => {
  const { app, db, headers, requestCode, confirm } = await fixture();
  try {
    const unauthenticated = await app.inject({ url: '/api/v1/notifications/preferences' });
    assert.equal(unauthenticated.statusCode, 401);
    for (const channel of ['email', 'sms'] as const) {
      const denied = await app.inject({ method: 'PATCH', url: '/api/v1/notifications/preferences', headers: headers(), payload: { [channel]: true } });
      assert.equal(denied.statusCode, 409, denied.body);
      assert.equal(denied.json().error.code, 'CONTACT_UNVERIFIED');
      const challenge = await requestCode(channel);
      const accepted = await confirm(challenge);
      assert.equal(accepted.statusCode, 200, accepted.body);
      assert.equal(accepted.json().data[channel].verified, true);
      assert.equal(accepted.json().data[channel].enabled, false);
      assert.equal((await confirm(challenge)).statusCode, 400);
    }
    const optin = await app.inject({ method: 'PATCH', url: '/api/v1/notifications/preferences', headers: headers(), payload: { email: true, sms: true } });
    assert.equal(optin.statusCode, 200, optin.body);
    assert.equal(optin.json().data.email.enabled, true);
    assert.equal(optin.json().data.sms.enabled, true);
    const created = await app.inject({ method: 'POST', url: '/api/v1/requests', headers: headers(),
      payload: { documentTypeId: 'barangay-clearance', purpose: 'Private resident purpose' } });
    assert.equal(created.statusCode, 201, created.body);
    assert.deepEqual(db.all("SELECT channel FROM notification_deliveries WHERE notification_id IS NOT NULL AND status='queued' ORDER BY channel")
      .map(row => row.channel), ['email', 'sms']);
    const disable = await app.inject({ method: 'PATCH', url: '/api/v1/notifications/preferences', headers: headers(), payload: { sms: false } });
    assert.equal(disable.statusCode, 200, disable.body);
    assert.equal(db.get("SELECT status FROM notification_deliveries WHERE channel='sms' AND notification_id IS NOT NULL")!.status, 'cancelled');
    assert.equal(db.get("SELECT status FROM notification_deliveries WHERE channel='email' AND notification_id IS NOT NULL")!.status, 'queued');
  } finally { await app.close(); }
});

test('verification and delivery records are private to the authenticated owner', async () => {
  const { app, db, headers, requestCode, confirm } = await fixture();
  try {
    const extraDestination = await app.inject({ method: 'POST', url: '/api/v1/notifications/verification', headers: headers(),
      payload: { channel: 'email', destination: 'unrelated@example.test' } });
    assert.equal(extraDestination.statusCode, 400);
    const challenge = await requestCode('email');
    const stranger = await confirm(challenge, 'other');
    assert.equal(stranger.statusCode, 400);
    assert.equal(stranger.json().error.code, 'VERIFICATION_INVALID');
    assert.equal(db.get('SELECT attempts FROM contact_challenges WHERE id=?', challenge.challengeId)!.attempts, 0);
    const otherList = await app.inject({ url: '/api/v1/notifications/deliveries', headers: headers('other') });
    assert.equal(otherList.statusCode, 200, otherList.body);
    assert.equal(otherList.json().pagination.total, 0);
    const ownerList = await app.inject({ url: '/api/v1/notifications/deliveries?status=accepted&page=1&limit=1', headers: headers() });
    assert.equal(ownerList.statusCode, 200, ownerList.body);
    assert.equal(ownerList.json().pagination.total, 1);
    assert.equal(ownerList.json().data[0].status, 'accepted');
    assert.equal(ownerList.json().data[0].providerId, 'test-provider-id');
    assert.equal(ownerList.json().data[0].nextAttemptAt, null);
    for (const secret of [challenge.code, 'body_encrypted', 'code_hash', 'test-only-key', 'test-only-token', 'resident@example.test']) {
      assert.equal(ownerList.body.includes(secret), false);
    }
    assert.equal((await confirm(challenge)).statusCode, 200);
  } finally { await app.close(); }
});

test('changing a profile phone invalidates contact verification and old challenges', async () => {
  const { app, db, ids, headers, requestCode, confirm } = await fixture();
  try {
    const first = await requestCode('sms');
    assert.equal((await confirm(first)).statusCode, 200);
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/v1/notifications/preferences', headers: headers(), payload: { sms: true } })).statusCode, 200);
    db.run('UPDATE contact_challenges SET created_at=? WHERE id=?', new Date(Date.now() - 61_000).toISOString(), first.challengeId);
    const pending = await requestCode('sms');
    const updated = await app.inject({ method: 'PATCH', url: '/api/v1/residents/me', headers: headers(), payload: { phone: '+639181234567' } });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal(db.get('SELECT phone FROM users WHERE id=?', ids.resident)!.phone, '+639181234567');
    const preferences = await app.inject({ url: '/api/v1/notifications/preferences', headers: headers() });
    assert.equal(preferences.json().data.sms.destination, '+639181234567');
    assert.equal(preferences.json().data.sms.verified, false);
    assert.equal(preferences.json().data.sms.enabled, false);
    assert.equal((await confirm(pending)).statusCode, 400);
    const enable = await app.inject({ method: 'PATCH', url: '/api/v1/notifications/preferences', headers: headers(), payload: { sms: true } });
    assert.equal(enable.statusCode, 409);
  } finally { await app.close(); }
});

test('five wrong codes lock a challenge even when the correct code is later supplied', async () => {
  const { app, db, requestCode, confirm } = await fixture();
  try {
    const challenge = await requestCode('email');
    const incorrect = challenge.code === '000000' ? '000001' : '000000';
    for (let attempt = 1; attempt <= 5; attempt++) {
      const rejected = await confirm({ ...challenge, code: incorrect });
      assert.equal(rejected.statusCode, 400, rejected.body);
      assert.equal(db.get('SELECT attempts FROM contact_challenges WHERE id=?', challenge.challengeId)!.attempts, attempt);
    }
    assert.equal((await confirm(challenge)).statusCode, 400);
    assert.equal(db.get('SELECT COUNT(*) AS count FROM notification_contacts')!.count, 0);
  } finally { await app.close(); }
});

test('expired codes are rejected without granting a verified contact', async () => {
  const { app, db, requestCode, confirm } = await fixture();
  try {
    const challenge = await requestCode('email');
    db.run('UPDATE contact_challenges SET expires_at=? WHERE id=?', new Date(Date.now() - 1000).toISOString(), challenge.challengeId);
    const rejected = await confirm(challenge);
    assert.equal(rejected.statusCode, 400, rejected.body);
    assert.equal(rejected.json().error.code, 'VERIFICATION_INVALID');
    assert.equal(db.get('SELECT COUNT(*) AS count FROM notification_contacts')!.count, 0);
  } finally { await app.close(); }
});

test('verification resend cooldown and rolling daily limits are enforced in persistent storage', async () => {
  const { app, db, ids, headers, requestCode } = await fixture();
  try {
    const first = await requestCode('email');
    const cooldown = await app.inject({ method: 'POST', url: '/api/v1/notifications/verification', headers: headers(), payload: { channel: 'email' } });
    assert.equal(cooldown.statusCode, 429, cooldown.body);
    assert.equal(cooldown.json().error.code, 'VERIFICATION_LIMIT');
    const earlier = new Date(Date.now() - 120_000).toISOString();
    db.run('UPDATE contact_challenges SET created_at=? WHERE id=?', earlier, first.challengeId);
    const second = await requestCode('email');
    assert.ok(db.get('SELECT consumed_at FROM contact_challenges WHERE id=?', first.challengeId)!.consumed_at);
    db.run('UPDATE contact_challenges SET created_at=? WHERE id=?', earlier, second.challengeId);
    for (let count = 0; count < 3; count++) {
      db.run(`INSERT INTO contact_challenges(id,user_id,channel,destination,code_hash,expires_at,created_at)
        VALUES (?,?,'email','resident@example.test','test-unused-hash',?,?)`, randomUUID(), ids.resident,
        new Date(Date.now() + 60_000).toISOString(), earlier);
    }
    const capped = await app.inject({ method: 'POST', url: '/api/v1/notifications/verification', headers: headers(), payload: { channel: 'email' } });
    assert.equal(capped.statusCode, 429, capped.body);
    assert.equal(capped.json().error.code, 'VERIFICATION_LIMIT');
    assert.equal(db.get('SELECT COUNT(*) AS count FROM contact_challenges')!.count, 5);
  } finally { await app.close(); }
});

test('disabled providers and invalid international phone numbers cannot queue verification messages', async () => {
  const disabled = await fixture(false);
  try {
    const current = await disabled.app.inject({ url: '/api/v1/notifications/preferences', headers: disabled.headers() });
    assert.equal(current.json().data.email.available, false);
    assert.equal(current.json().data.sms.available, false);
    for (const channel of ['email', 'sms'] as const) {
      const response = await disabled.app.inject({ method: 'POST', url: '/api/v1/notifications/verification', headers: disabled.headers(), payload: { channel } });
      assert.equal(response.statusCode, 409, response.body);
      assert.equal(response.json().error.code, 'CHANNEL_UNAVAILABLE');
    }
    assert.equal(disabled.db.get('SELECT COUNT(*) AS count FROM notification_deliveries')!.count, 0);
  } finally { await disabled.app.close(); }
  const enabled = await fixture();
  try {
    enabled.db.run('UPDATE users SET phone=? WHERE id=?', '09171234567', enabled.ids.resident);
    const response = await enabled.app.inject({ method: 'POST', url: '/api/v1/notifications/verification', headers: enabled.headers(), payload: { channel: 'sms' } });
    assert.equal(response.statusCode, 400, response.body);
    assert.equal(response.json().error.code, 'CONTACT_INVALID');
    assert.equal(enabled.db.get('SELECT COUNT(*) AS count FROM notification_deliveries')!.count, 0);
  } finally { await enabled.app.close(); }
});
