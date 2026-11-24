import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readConfig } from '../src/config.ts';
import { Db } from '../src/db.ts';
import { notify, type Context } from '../src/context.ts';
import { id, now } from '../src/lib.ts';
import { migrations } from '../src/migrations.ts';
import { processNextDelivery, startDeliveryWorker, type DeliverySender } from '../src/delivery.ts';

function configuration(databasePath = ':memory:') {
  return readConfig({ NODE_ENV: 'test', DATABASE_PATH: databasePath, JWT_SECRET: 'delivery-integration-secret-'.repeat(3),
    EMAIL_ENABLED: 'true', RESEND_API_KEY: 'fake-key', EMAIL_FROM: 'updates@example.test',
    SMS_ENABLED: 'true', TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`, TWILIO_AUTH_TOKEN: 'fake-token', TWILIO_FROM: '+15005550006' });
}
function seed(ctx: Context) {
  const userId = id();
  ctx.db.run(`INSERT INTO users(id,email,password_hash,full_name,phone,address,role,created_at,updated_at)
    VALUES (?,?,'unused','Delivery Resident','+639171234567','Example address','resident',?,?)`, userId, `${userId}@example.test`, now(), now());
  ctx.db.run(`INSERT INTO notification_contacts VALUES (?,'email',?,?,1)`, userId, `${userId}@example.test`, now());
  ctx.db.run(`INSERT INTO notification_contacts VALUES (?,'sms','+639171234567',?,1)`, userId, now());
  return userId;
}
function enqueue(ctx: Context, userId: string) {
  ctx.db.transaction(() => notify(ctx, userId, null, 'Private staff note: do not expose outside the account.'));
}

test('request notifications and both delivery jobs commit atomically, with generic encrypted payloads', async () => {
  const ctx = { db: new Db(':memory:'), config: configuration() };
  try {
    const userId = seed(ctx);
    assert.throws(() => ctx.db.transaction(() => { notify(ctx, userId, null, 'rolled back'); throw new Error('rollback'); }));
    assert.equal(ctx.db.get('SELECT COUNT(*) AS count FROM notifications')!.count, 0);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS count FROM notification_deliveries')!.count, 0);
    enqueue(ctx, userId);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS count FROM notification_deliveries')!.count, 2);
    const stored = JSON.stringify(ctx.db.all('SELECT * FROM notification_deliveries'));
    assert.equal(stored.includes('Private staff note'), false);
    const channels: string[] = [];
    const sender: DeliverySender = async (_config, input) => {
      channels.push(input.channel);
      assert.equal(input.body, 'You have a new update in Barangay E-Service. Sign in to view it.');
      assert.ok(input.channel === 'sms' ? input.destination === '+639171234567' : input.destination.endsWith('@example.test'));
      return { status: 'accepted', providerId: `provider-${input.channel}` };
    };
    assert.equal(await processNextDelivery(ctx, sender), true);
    assert.equal(await processNextDelivery(ctx, sender), true);
    assert.equal(await processNextDelivery(ctx, sender), false);
    assert.deepEqual(channels.sort(), ['email', 'sms']);
    for (const row of ctx.db.all('SELECT * FROM notification_deliveries')) {
      assert.equal(row.status, 'accepted'); assert.equal(row.attempts, 1); assert.equal(row.body_encrypted, null);
    }
  } finally { ctx.db.close(); }
});

test('only opted-in available channels are enqueued; in-app updates work when providers are disabled', () => {
  const ctx = { db: new Db(':memory:'), config: configuration() };
  try {
    const userId = seed(ctx);
    ctx.config.delivery.emailEnabled = false;
    ctx.config.delivery.smsEnabled = false;
    enqueue(ctx, userId);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS count FROM notifications')!.count, 1);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS count FROM notification_deliveries')!.count, 0);
    ctx.config.delivery.emailEnabled = true;
    ctx.db.run('UPDATE notification_contacts SET enabled=0 WHERE user_id=?', userId);
    enqueue(ctx, userId);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS count FROM notification_deliveries')!.count, 0);
  } finally { ctx.db.close(); }
});

test('rate-limited delivery waits, retries with the same job ID, then stops at the configured limit', async () => {
  const ctx = { db: new Db(':memory:'), config: configuration() };
  try {
    ctx.config.delivery.smsEnabled = false;
    ctx.config.delivery.maxAttempts = 2;
    enqueue(ctx, seed(ctx));
    const ids: string[] = [];
    const sender: DeliverySender = async (_config, input) => { ids.push(input.id); return { status: 'retry', errorCode: 'PROVIDER_RATE_LIMIT', retryAfterSeconds: 120 }; };
    const before = Date.now();
    await processNextDelivery(ctx, sender);
    const row = ctx.db.get('SELECT * FROM notification_deliveries')!;
    assert.equal(row.status, 'queued'); assert.equal(row.attempts, 1);
    assert.ok(Date.parse(row.next_attempt_at) >= before + 120_000);
    assert.equal(await processNextDelivery(ctx, sender), false);
    ctx.db.run('UPDATE notification_deliveries SET next_attempt_at=?', new Date(Date.now() - 1000).toISOString());
    await processNextDelivery(ctx, sender);
    const final = ctx.db.get('SELECT * FROM notification_deliveries')!;
    assert.equal(final.status, 'failed'); assert.equal(final.error_code, 'retry_limit_reached');
    assert.equal(final.body_encrypted, null); assert.equal(final.attempts, 2);
    assert.deepEqual(ids, [row.id, row.id]);
  } finally { ctx.db.close(); }
});

test('overlapping workers cannot send the same queued message twice', async () => {
  const ctx = { db: new Db(':memory:'), config: configuration() };
  try {
    ctx.config.delivery.smsEnabled = false;
    enqueue(ctx, seed(ctx));
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let calls = 0;
    const sender: DeliverySender = async () => { calls++; await gate; return { status: 'accepted', providerId: 'one' }; };
    const first = processNextDelivery(ctx, sender);
    assert.equal(await processNextDelivery(ctx, sender), false);
    release(); await first;
    assert.equal(calls, 1);
    assert.equal(ctx.db.get('SELECT status FROM notification_deliveries')!.status, 'accepted');
  } finally { ctx.db.close(); }
});

test('uncertain and interrupted deliveries are never automatically replayed', async () => {
  const ctx = { db: new Db(':memory:'), config: configuration() };
  try {
    ctx.config.delivery.smsEnabled = false;
    const userId = seed(ctx);
    enqueue(ctx, userId);
    let calls = 0;
    const sender: DeliverySender = async () => { calls++; throw new Error('private provider response'); };
    await processNextDelivery(ctx, sender);
    assert.equal(await processNextDelivery(ctx, sender), false);
    const failed = ctx.db.get('SELECT * FROM notification_deliveries')!;
    assert.equal(failed.status, 'unknown'); assert.equal(failed.body_encrypted, null);
    enqueue(ctx, userId);
    ctx.db.run("UPDATE notification_deliveries SET status='processing',locked_at=? WHERE status='queued'", new Date(Date.now() - 61_000).toISOString());
    assert.equal(await processNextDelivery(ctx, sender), false);
    assert.equal(ctx.db.get("SELECT COUNT(*) AS count FROM notification_deliveries WHERE status='unknown'")!.count, 2);
    assert.equal(calls, 1);
  } finally { ctx.db.close(); }
});

test('contact changes, opt-out and disabled accounts prevent queued delivery', async () => {
  const ctx = { db: new Db(':memory:'), config: configuration() };
  try {
    const userId = seed(ctx);
    enqueue(ctx, userId);
    ctx.db.run('UPDATE users SET email=? WHERE id=?', 'changed@example.test', userId);
    assert.equal(ctx.db.get("SELECT status FROM notification_deliveries WHERE channel='email'")!.status, 'cancelled');
    ctx.db.run("UPDATE notification_contacts SET enabled=0 WHERE user_id=? AND channel='sms'", userId);
    let calls = 0;
    const sender: DeliverySender = async () => { calls++; return { status: 'accepted', providerId: 'never' }; };
    await processNextDelivery(ctx, sender);
    assert.equal(ctx.db.get("SELECT status FROM notification_deliveries WHERE channel='sms'")!.status, 'cancelled');
    ctx.db.run("UPDATE notification_contacts SET enabled=1 WHERE user_id=? AND channel='sms'", userId);
    enqueue(ctx, userId);
    ctx.db.run('UPDATE users SET is_active=0 WHERE id=?', userId);
    assert.equal(await processNextDelivery(ctx, sender), false);
    assert.equal(calls, 0);
    assert.equal(ctx.db.get("SELECT COUNT(*) AS count FROM notification_deliveries WHERE status='cancelled'")!.count, 3);
  } finally { ctx.db.close(); }
});

test('payload tampering and secret rotation fail closed without contacting providers', async () => {
  const ctx = { db: new Db(':memory:'), config: configuration() };
  try {
    enqueue(ctx, seed(ctx));
    ctx.config.jwtSecret = 'different-encryption-key-'.repeat(4);
    const sender: DeliverySender = async () => { assert.fail('Unreadable payload must not be sent'); };
    await processNextDelivery(ctx, sender);
    ctx.db.run("UPDATE notification_deliveries SET body_encrypted='invalid' WHERE status='queued'");
    await processNextDelivery(ctx, sender);
    assert.equal(ctx.db.get("SELECT COUNT(*) AS count FROM notification_deliveries WHERE status='failed' AND error_code='payload_unreadable'")!.count, 2);
  } finally { ctx.db.close(); }
});

test('v1 databases upgrade without losing records and queued messages survive restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'barangay-delivery-'));
  const databasePath = join(directory, 'service.sqlite');
  let db: Db | undefined;
  try {
    const legacy = new DatabaseSync(databasePath);
    try {
      legacy.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,applied_at TEXT NOT NULL)');
      legacy.exec(migrations[0]!.sql);
      legacy.prepare('INSERT INTO schema_migrations VALUES (1,?)').run(now());
      legacy.prepare("UPDATE document_types SET description='Preserve existing catalog' WHERE id='barangay-clearance'").run();
    } finally { legacy.close(); }
    db = new Db(databasePath);
    const config = configuration(databasePath);
    config.delivery.smsEnabled = false;
    enqueue({ db, config }, seed({ db, config }));
    assert.equal(db.get('SELECT COUNT(*) AS count FROM schema_migrations')!.count, migrations.length);
    db.close(); db = new Db(databasePath);
    assert.equal(db.get("SELECT description FROM document_types WHERE id='barangay-clearance'")!.description, 'Preserve existing catalog');
    await processNextDelivery({ db, config }, async () => ({ status: 'accepted', providerId: 'after-restart' }));
    assert.equal(db.get('SELECT provider_id FROM notification_deliveries')!.provider_id, 'after-restart');
  } finally {
    db?.close();
    // Remove only files inside this test's freshly created temporary directory.
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  }
});

test('enabled channels require credentials and disabled defaults need none', () => {
  const base = { JWT_SECRET: 'configuration-test-secret-'.repeat(3) };
  assert.equal(readConfig(base).delivery.emailEnabled, false);
  assert.equal(readConfig(base).delivery.smsEnabled, false);
  assert.throws(() => readConfig({ ...base, EMAIL_ENABLED: 'true' }), /RESEND_API_KEY/);
  assert.throws(() => readConfig({ ...base, SMS_ENABLED: 'true' }), /TWILIO_ACCOUNT_SID/);
  assert.throws(() => readConfig({ ...base, EMAIL_ENABLED: 'false', DELIVERY_POLL_INTERVAL_MS: '0' }));
});

test('background worker starts automatically and shutdown awaits its active send before stopping', async () => {
  const ctx = { db: new Db(':memory:'), config: configuration() };
  let stop: (() => Promise<void>) | undefined;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  try {
    enqueue(ctx, seed(ctx));
    let calls = 0;
    stop = startDeliveryWorker(ctx, () => assert.fail('Worker error'), async () => {
      calls++; await gate; return { status: 'accepted', providerId: 'completed-during-shutdown' };
    });
    assert.equal(calls, 1);
    let stopped = false;
    const closing = stop().then(() => { stopped = true; });
    await Promise.resolve();
    assert.equal(stopped, false);
    release(); await closing;
    assert.equal(calls, 1);
    assert.equal(ctx.db.get("SELECT COUNT(*) AS count FROM notification_deliveries WHERE status='accepted'")!.count, 1);
    assert.equal(ctx.db.get("SELECT COUNT(*) AS count FROM notification_deliveries WHERE status='queued'")!.count, 1);
  } finally { release(); await stop?.(); ctx.db.close(); }
});
