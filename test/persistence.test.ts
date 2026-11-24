import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backup } from 'node:sqlite';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { Db } from '../src/db.ts';
import { migrations } from '../src/migrations.ts';

test('requests, private file bytes, notifications, and sessions survive restart and a SQLite backup', async () => {
  const temporaryRoot = resolve(tmpdir());
  const directory = mkdtempSync(join(temporaryRoot, 'barangay-persistence-'));
  const databasePath = join(directory, 'service.sqlite');
  const backupPath = join(directory, 'backup.sqlite');
  const config = readConfig({ NODE_ENV: 'test', DATABASE_PATH: databasePath, JWT_SECRET: 'persistence-test-signing-key-'.repeat(3) });
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;
  let backupDb: Db | undefined;
  try {
    const initialDb = new Db(databasePath);
    const userId = randomUUID();
    const sessionId = randomUUID();
    const timestamp = new Date().toISOString();
    initialDb.run(`INSERT INTO users (id,email,password_hash,full_name,address,role,is_active,created_at,updated_at)
      VALUES (?,?,?,? ,?,'resident',1,?,?)`, userId, 'persistent@example.test', 'unused-test-hash', 'Persistent Resident', '12 Persistence Street', timestamp, timestamp);
    initialDb.run('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES (?,?,?,?)', sessionId, userId,
      new Date(Date.now() + 3_600_000).toISOString(), timestamp);
    app = await buildApp({ config, db: initialDb, logger: false, rateLimit: false });
    const token = app.jwt.sign({ sub: userId, jti: sessionId }, { expiresIn: 3600 });
    const headers = { authorization: `Bearer ${token}` };
    const created = await app.inject({ method: 'POST', url: '/api/v1/requests', headers,
      payload: { documentTypeId: 'barangay-clearance', purpose: 'Verify persisted records' } });
    assert.equal(created.statusCode, 201, created.body);
    const request = created.json().data;
    const fileBytes = Buffer.from('%PDF-1.4\n% Test fixture with byte preservation\n%%EOF\n');
    const attachment = await app.inject({ method: 'POST', url: `/api/v1/requests/${request.id}/attachments`, headers,
      payload: { fileName: 'proof.pdf', contentType: 'application/pdf', contentBase64: fileBytes.toString('base64') } });
    assert.equal(attachment.statusCode, 201, attachment.body);
    const attachmentId = attachment.json().data.id;
    const beforeClose = initialDb.get('SELECT COUNT(*) AS count FROM audit_logs')!.count;
    await backup(initialDb.connection, backupPath);
    await app.close();
    app = undefined;

    const reopenedDb = new Db(databasePath);
    app = await buildApp({ config, db: reopenedDb, logger: false, rateLimit: false });
    const profile = await app.inject({ url: '/api/v1/auth/me', headers });
    assert.equal(profile.statusCode, 200, profile.body);
    assert.equal(profile.json().data.id, userId);
    const stored = await app.inject({ url: `/api/v1/requests/${request.id}`, headers });
    assert.equal(stored.statusCode, 200, stored.body);
    assert.equal(stored.json().data.reference, request.reference);
    assert.equal(stored.json().data.history.length, 1);
    const downloaded = await app.inject({ url: `/api/v1/requests/${request.id}/attachments/${attachmentId}`, headers });
    assert.equal(downloaded.statusCode, 200, downloaded.body);
    assert.deepEqual(downloaded.rawPayload, fileBytes);
    assert.match(String(downloaded.headers['content-disposition']), /^attachment;/);
    const notifications = await app.inject({ url: '/api/v1/notifications', headers });
    assert.equal(notifications.json().pagination.total, 1);
    assert.equal(reopenedDb.get('SELECT COUNT(*) AS count FROM audit_logs')!.count, beforeClose);
    assert.equal(reopenedDb.get('SELECT COUNT(*) AS count FROM document_types')!.count, 3);
    assert.equal(reopenedDb.get('SELECT COUNT(*) AS count FROM schema_migrations')!.count, migrations.length);

    backupDb = new Db(backupPath);
    assert.equal(backupDb.get('SELECT reference FROM requests WHERE id = ?', request.id)!.reference, request.reference);
    assert.deepEqual(Buffer.from(backupDb.get('SELECT content FROM request_attachments WHERE id = ?', attachmentId)!.content), fileBytes);
    assert.equal(backupDb.get('SELECT COUNT(*) AS count FROM sessions')!.count, 1);
  } finally {
    await app?.close();
    backupDb?.close();
    // Delete only files created inside this freshly allocated temporary directory.
    assert.equal(resolve(directory).startsWith(temporaryRoot + '\\') || resolve(directory).startsWith(temporaryRoot + '/'), true);
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  }
});

test('health, CORS, and security headers pass through the HTTP request pipeline', async () => {
  const config = readConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', JWT_SECRET: 'http-test-signing-key-'.repeat(4), CORS_ORIGINS: 'http://localhost:5173' });
  const app = await buildApp({ config, logger: false });
  try {
    const response = await app.inject({url:'/health', headers:{origin:'http://localhost:5173'}});
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok' });
    assert.equal(response.headers['access-control-allow-origin'], 'http://localhost:5173');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['cache-control'], 'no-store');
    const deniedOrigin = await app.inject({url:'/health',headers:{origin:'https://untrusted.example'}});
    assert.equal(deniedOrigin.headers['access-control-allow-origin'], undefined);
    const protectedResponse = await app.inject({url:'/api/v1/auth/me'});
    assert.equal(protectedResponse.statusCode, 401);
  } finally { await app.close(); }
});
