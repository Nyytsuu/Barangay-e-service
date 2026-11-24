import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { Db } from '../src/db.ts';
import type { InjectOptions } from 'fastify';

const pdf = Buffer.from('%PDF-1.7\nA small attachment fixture.\n%%EOF');
const upload = (content = pdf, fileName = 'proof.pdf') => ({ fileName, contentType: 'application/pdf', contentBase64: content.toString('base64') });

async function fixture() {
  const config = readConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', JWT_SECRET: 'workflow-test-secret-'.repeat(4) });
  const db = new Db(':memory:');
  const ids = { resident: randomUUID(), otherResident: randomUUID(), staff: randomUUID(), otherStaff: randomUUID(), admin: randomUUID() };
  const timestamp = new Date().toISOString();
  for (const [name, userId] of Object.entries(ids)) {
    const role = name === 'otherResident' ? 'resident' : name === 'otherStaff' ? 'staff' : name;
    db.run(`INSERT INTO users(id,email,password_hash,full_name,address,role,is_active,created_at,updated_at)
      VALUES (?,?,?,?,?,?,1,?,?)`, userId, `${name}@example.test`, 'not-used-by-session-fixture', name,
      `${name} Street, Barangay Uno`, role, timestamp, timestamp);
  }
  const app = await buildApp({ config, db, logger: false, rateLimit: false });
  const tokens: Record<string, string> = {};
  for (const [name, userId] of Object.entries(ids)) {
    const sessionId = randomUUID();
    db.run('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES (?,?,?,?)',
      sessionId, userId, new Date(Date.now() + 3600_000).toISOString(), timestamp);
    tokens[name] = app.jwt.sign({ sub: userId, jti: sessionId }, { expiresIn: 3600 });
  }
  const call = (actor: keyof typeof ids, method: InjectOptions['method'], url: string, payload?: unknown) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${tokens[actor]}` }, payload: payload as InjectOptions['payload'] });
  async function create(actor: keyof typeof ids = 'resident', documentTypeId = 'barangay-clearance') {
    const response = await call(actor, 'POST', '/api/v1/requests', { documentTypeId, purpose: 'Employment application', details: { employer: 'Sample office' } });
    assert.equal(response.statusCode, 201, response.body);
    return response.json().data;
  }
  return { app, db, ids, call, create };
}

test('request workflow rejects skipped steps, requires rejection reasons, and records every valid transition', async () => {
  const f = await fixture();
  try {
    let request = await f.create();
    const url = `/api/v1/requests/${request.id}/status`;
    assert.equal((await f.call('resident', 'PATCH', url, { status: 'approved', version: 1 })).statusCode, 403);
    assert.equal((await f.call('staff', 'PATCH', url, { status: 'released', version: 1 })).statusCode, 409);
    assert.equal((await f.call('staff', 'PATCH', url, { status: 'rejected', version: 1 })).statusCode, 400);
    assert.equal(f.db.get('SELECT COUNT(*) AS count FROM request_history WHERE request_id=?', request.id)!.count, 1);
    for (const status of ['processing', 'approved', 'ready_for_pickup', 'released']) {
      const result = await f.call('staff', 'PATCH', url, { status, version: request.version });
      assert.equal(result.statusCode, 200, result.body);
      request = result.json().data;
      assert.equal(request.status, status);
      assert.equal(request.processedByStaffId, f.ids.staff);
    }
    const read = await f.call('resident', 'GET', `/api/v1/requests/${request.id}`);
    assert.deepEqual(read.json().data.history.map((row: { toStatus: string }) => row.toStatus),
      ['pending', 'processing', 'approved', 'ready_for_pickup', 'released']);
    assert.equal(f.db.get('SELECT COUNT(*) AS count FROM notifications WHERE request_id=?', request.id)!.count, 5);
    assert.equal((await f.call('admin', 'PATCH', url, { status: 'processing', version: request.version })).statusCode, 409);
    assert.equal((await f.call('resident', 'POST', `/api/v1/requests/${request.id}/attachments`, upload())).statusCode, 409);
    const rejectable = await f.create();
    const rejected = await f.call('staff', 'PATCH', `/api/v1/requests/${rejectable.id}/status`, { status: 'rejected', version: 1, note: 'Missing proof of residence.' });
    assert.equal(rejected.statusCode, 200, rejected.body);
    assert.equal(rejected.json().data.status, 'rejected');
  } finally { await f.app.close(); }
});

test('residents cannot access another resident request, comments, or attachment IDs', async () => {
  const f = await fixture();
  try {
    const request = await f.create();
    const own = await f.create('otherResident');
    const base = `/api/v1/requests/${request.id}`;
    const uploaded = await f.call('resident', 'POST', `${base}/attachments`, upload());
    assert.equal(uploaded.statusCode, 201, uploaded.body);
    const attachmentId = uploaded.json().data.id;
    const forbidden: Array<[InjectOptions['method'], string, unknown?]> = [
      ['GET', base], ['PATCH', `${base}/status`, { status: 'cancelled', version: 1 }],
      ['GET', `${base}/comments`], ['POST', `${base}/comments`, { body: 'Unauthorized comment' }],
      ['GET', `${base}/attachments`], ['POST', `${base}/attachments`, upload()],
      ['GET', `${base}/attachments/${attachmentId}`], ['DELETE', `${base}/attachments/${attachmentId}`],
      ['GET', `/api/v1/requests/${own.id}/attachments/${attachmentId}`],
      ['DELETE', `/api/v1/requests/${own.id}/attachments/${attachmentId}`],
    ];
    for (const [method, url, payload] of forbidden) {
      const response = await f.call('otherResident', method, url, payload);
      assert.equal(response.statusCode, 404, `${method} ${url}: ${response.body}`);
    }
    const listing = await f.call('otherResident', 'GET', '/api/v1/requests');
    assert.deepEqual(listing.json().data.map((row: { id: string }) => row.id), [own.id]);
    assert.equal((await f.call('otherResident', 'GET', `/api/v1/requests?residentId=${f.ids.resident}`)).statusCode, 403);
    const download = await f.call('resident', 'GET', `${base}/attachments/${attachmentId}`);
    assert.equal(download.statusCode, 200);
    assert.deepEqual(download.rawPayload, pdf);
    assert.match(download.headers['content-disposition'] as string, /^attachment;/);
    assert.equal(f.db.get('SELECT COUNT(*) AS count FROM request_comments WHERE request_id=?', request.id)!.count, 0);
  } finally { await f.app.close(); }
});

test('internal notes stay private and residents can only cancel pending requests', async () => {
  const f = await fixture();
  try {
    const request = await f.create();
    const base = `/api/v1/requests/${request.id}`;
    assert.equal((await f.call('resident', 'POST', `${base}/comments`, { body: 'Hidden note', isInternal: true })).statusCode, 403);
    assert.equal((await f.call('staff', 'POST', `${base}/comments`, { body: 'Private identity review', isInternal: true })).statusCode, 201);
    assert.equal((await f.call('staff', 'POST', `${base}/comments`, { body: 'Please bring your ID.' })).statusCode, 201);
    const residentComments = await f.call('resident', 'GET', `${base}/comments`);
    assert.equal(residentComments.json().pagination.total, 1);
    assert.equal(residentComments.json().data[0].body, 'Please bring your ID.');
    const staffComments = await f.call('staff', 'GET', `${base}/comments`);
    assert.equal(staffComments.json().pagination.total, 2);
    const cancelled = await f.call('resident', 'PATCH', `${base}/status`, { status: 'cancelled', version: 1 });
    assert.equal(cancelled.statusCode, 200, cancelled.body);
    assert.equal((await f.call('staff', 'PATCH', `${base}/status`, { status: 'processing', version: 2 })).statusCode, 409);
    const active = await f.create();
    await f.call('staff', 'PATCH', `/api/v1/requests/${active.id}/status`, { status: 'processing', version: 1 });
    assert.equal((await f.call('resident', 'PATCH', `/api/v1/requests/${active.id}/status`, { status: 'cancelled', version: 2 })).statusCode, 403);
  } finally { await f.app.close(); }
});

test('concurrent version updates commit once and staff assignment restricts later changes', async () => {
  const f = await fixture();
  try {
    const request = await f.create();
    const base = `/api/v1/requests/${request.id}`;
    const results = await Promise.all([
      f.call('staff', 'PATCH', `${base}/status`, { status: 'processing', version: 1 }),
      f.call('staff', 'PATCH', `${base}/status`, { status: 'processing', version: 1 }),
    ]);
    assert.deepEqual(results.map(response => response.statusCode).sort(), [200, 409]);
    assert.equal(results.find(response => response.statusCode === 409)!.json().error.code, 'VERSION_CONFLICT');
    assert.equal(f.db.get('SELECT COUNT(*) AS count FROM request_history WHERE request_id=?', request.id)!.count, 2);
    assert.equal(f.db.get('SELECT COUNT(*) AS count FROM notifications WHERE request_id=?', request.id)!.count, 2);
    assert.equal((await f.call('otherStaff', 'PATCH', `${base}/status`, { status: 'approved', version: 2 })).statusCode, 403);
    assert.equal((await f.call('otherStaff', 'POST', `${base}/attachments`, upload())).statusCode, 403);
    assert.equal((await f.call('otherStaff', 'PATCH', `${base}/assignment`, { staffId: f.ids.otherStaff, version: 2 })).statusCode, 403);
    const assigned = await f.call('admin', 'PATCH', `${base}/assignment`, { staffId: f.ids.otherStaff, version: 2 });
    assert.equal(assigned.statusCode, 200, assigned.body);
    assert.equal(assigned.json().data.version, 3);
    assert.equal((await f.call('staff', 'PATCH', `${base}/status`, { status: 'approved', version: 3 })).statusCode, 403);
    assert.equal((await f.call('otherStaff', 'PATCH', `${base}/status`, { status: 'approved', version: 3 })).statusCode, 200);
  } finally { await f.app.close(); }
});

test('a failed notification rolls back status, version, history, and audit changes', async () => {
  const f = await fixture();
  try {
    const request = await f.create();
    const before = f.db.get('SELECT * FROM requests WHERE id=?', request.id);
    const count = (table: string) => f.db.get(`SELECT COUNT(*) AS count FROM ${table}`)!.count;
    const counts = { history: count('request_history'), notifications: count('notifications'), audit: count('audit_logs') };
    f.db.connection.exec("CREATE TRIGGER test_notification_failure BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT, 'Simulated delivery storage failure'); END;");
    const result = await f.call('staff', 'PATCH', `/api/v1/requests/${request.id}/status`, { status: 'processing', version: 1 });
    assert.equal(result.statusCode, 500, result.body);
    assert.deepEqual(f.db.get('SELECT * FROM requests WHERE id=?', request.id), before);
    assert.deepEqual({ history: count('request_history'), notifications: count('notifications'), audit: count('audit_logs') }, counts);
    f.db.connection.exec('DROP TRIGGER test_notification_failure');
    assert.equal((await f.call('staff', 'PATCH', `/api/v1/requests/${request.id}/status`, { status: 'processing', version: 1 })).statusCode, 200);
  } finally { await f.app.close(); }
});

test('request snapshots survive catalog/profile edits and inactive services reject new requests', async () => {
  const f = await fixture();
  try {
    const request = await f.create();
    const updated = await f.call('admin', 'PATCH', '/api/v1/document-types/barangay-clearance', { name: 'Updated Clearance', feeCentavos: 12345, requirements: ['Additional proof'] });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal((await f.call('resident', 'PATCH', '/api/v1/residents/me', { fullName: 'Updated Name', address: '99 Different Street' })).statusCode, 200);
    const snapshot = (await f.call('resident', 'GET', `/api/v1/requests/${request.id}`)).json().data;
    assert.deepEqual(snapshot.residentSnapshot, request.residentSnapshot);
    assert.deepEqual(snapshot.serviceSnapshot, request.serviceSnapshot);
    assert.equal(snapshot.feeCentavos, 0);
    const fresh = await f.create();
    assert.equal(fresh.feeCentavos, 12345);
    assert.equal(fresh.residentSnapshot.fullName, 'Updated Name');
    assert.equal((await f.call('admin', 'DELETE', '/api/v1/document-types/barangay-clearance')).statusCode, 204);
    const rejected = await f.call('resident', 'POST', '/api/v1/requests', { documentTypeId: 'barangay-clearance', purpose: 'Another purpose' });
    assert.equal(rejected.statusCode, 404);
    assert.equal((await f.call('resident', 'GET', `/api/v1/requests/${request.id}`)).statusCode, 200);
  } finally { await f.app.close(); }
});

test('attachment validation handles full 5 MiB files, oversized files, canonical base64, and count limits', async () => {
  const f = await fixture();
  try {
    const request = await f.create();
    const url = `/api/v1/requests/${request.id}/attachments`;
    const large = Buffer.alloc(5 * 1024 * 1024, 32);
    pdf.copy(large);
    const valid = await f.call('resident', 'POST', url, upload(large));
    assert.equal(valid.statusCode, 201, valid.body);
    assert.equal(valid.json().data.byteSize, large.length);
    const downloaded = await f.call('resident', 'GET', `${url}/${valid.json().data.id}`);
    assert.deepEqual(downloaded.rawPayload, large);
    const oversized = Buffer.concat([large, Buffer.from('x')]);
    const tooBig = await f.call('resident', 'POST', url, upload(oversized));
    assert.equal(tooBig.statusCode, 413, tooBig.body);
    for (const payload of [
      { ...upload(), fileName: '../proof.pdf' },
      { ...upload(), fileName: 'proof\r\n.pdf' },
      { ...upload(), contentBase64: '%%%%' },
      { ...upload(), contentBase64: 'AAAA=AAA' },
      { ...upload(), contentBase64: 'Zh==' },
      upload(Buffer.from('Not a PDF')),
      { ...upload(), contentType: 'image/png' },
    ]) {
      const response = await f.call('resident', 'POST', url, payload);
      assert.equal(response.statusCode, 400, response.body);
    }
    for (let i = 1; i < 10; i++) assert.equal((await f.call('resident', 'POST', url, upload(pdf, `proof-${i}.pdf`))).statusCode, 201);
    const overLimit = await f.call('resident', 'POST', url, upload());
    assert.equal(overLimit.statusCode, 409, overLimit.body);
    assert.equal(overLimit.json().error.code, 'ATTACHMENT_LIMIT');
    assert.equal(f.db.get('SELECT COUNT(*) AS count FROM request_attachments WHERE request_id=?', request.id)!.count, 10);
  } finally { await f.app.close(); }
});

test('request filters and pagination preserve resident ownership and reject malformed input', async () => {
  const f = await fixture();
  try {
    const first = await f.create();
    await f.create();
    await f.create('otherResident');
    const page = await f.call('resident', 'GET', '/api/v1/requests?page=2&limit=1');
    assert.equal(page.statusCode, 200, page.body);
    assert.equal(page.json().pagination.total, 2);
    assert.equal(page.json().data.length, 1);
    assert.equal(page.json().data[0].residentId, f.ids.resident);
    const search = await f.call('resident', 'GET', `/api/v1/requests?search=${first.reference}`);
    assert.equal(search.json().pagination.total, 1);
    assert.equal(search.json().data[0].id, first.id);
    const escaped = await f.call('resident', 'GET', '/api/v1/requests?search=%25');
    assert.equal(escaped.json().pagination.total, 0);
    for (const suffix of ['?page=0', '?limit=101', '?status=not_a_status', '?createdFrom=2030-01-01T00:00:00Z&createdTo=2020-01-01T00:00:00Z']) {
      const response = await f.call('resident', 'GET', `/api/v1/requests${suffix}`);
      assert.equal(response.statusCode, 400, response.body);
    }
    const escalated = await f.call('resident', 'POST', '/api/v1/requests', { documentTypeId: 'barangay-clearance', purpose: 'Valid purpose', status: 'approved', residentId: f.ids.otherResident });
    assert.equal(escalated.statusCode, 400);
    assert.equal(f.db.get('SELECT COUNT(*) AS count FROM requests')!.count, 3);
  } finally { await f.app.close(); }
});
