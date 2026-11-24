import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { Db } from '../src/db.ts';
import { audit, notify } from '../src/context.ts';

async function fixture() {
  const config = readConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', JWT_SECRET: 'catalog-report-test-secret-'.repeat(3) });
  const db = new Db(':memory:');
  const ids = { resident: randomUUID(), otherResident: randomUUID(), staff: randomUUID(), admin: randomUUID() };
  const timestamp = new Date().toISOString();
  for (const [name, userId] of Object.entries(ids)) {
    const role = name === 'otherResident' ? 'resident' : name;
    db.run(`INSERT INTO users (id,email,password_hash,full_name,address,role,is_active,created_at,updated_at)
      VALUES (?,?,?,?,?,?,1,?,?)`, userId, `${name.toLowerCase()}@example.test`, 'unused-test-hash', name,
    '12 Test Street, Barangay Uno', role, timestamp, timestamp);
  }
  const app = await buildApp({ config, db, logger: false, rateLimit: false });
  const headers = {} as Record<keyof typeof ids, { authorization: string }>;
  for (const [name, userId] of Object.entries(ids)) {
    const sessionId = randomUUID();
    db.run('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES (?,?,?,?)', sessionId, userId,
      new Date(Date.now() + 3_600_000).toISOString(), timestamp);
    headers[name as keyof typeof ids] = { authorization: `Bearer ${app.jwt.sign({ sub: userId, jti: sessionId }, { expiresIn: 3600 })}` };
  }
  return { app, db, config, ids, headers };
}

test('catalog changes require admin access, preserve omitted fields, and deactivate without deleting requests', async () => {
  const { app, db, headers } = await fixture();
  try {
    const input = { name: 'Test Permit', description: 'A service used for the regression.', requirements: ['Proof of residence'], feeCentavos: 12500, processingDays: 7 };
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/document-types', payload: input })).statusCode, 401);
    for (const role of ['resident', 'staff'] as const) {
      assert.equal((await app.inject({ method: 'POST', url: '/api/v1/document-types', headers: headers[role], payload: input })).statusCode, 403);
    }
    const created = await app.inject({ method: 'POST', url: '/api/v1/document-types', headers: headers.admin, payload: input });
    assert.equal(created.statusCode, 201, created.body);
    const serviceId = created.json().data.id;
    const changed = await app.inject({ method: 'PATCH', url: `/api/v1/document-types/${serviceId}`, headers: headers.admin, payload: { name: 'Updated Test Permit' } });
    assert.equal(changed.statusCode, 200, changed.body);
    assert.equal(changed.json().data.feeCentavos, 12500);
    assert.equal(changed.json().data.processingDays, 7);
    assert.equal(changed.json().data.description, input.description);
    assert.deepEqual(changed.json().data.requirements, input.requirements);
    assert.equal((await app.inject({ method: 'PATCH', url: `/api/v1/document-types/${serviceId}`, headers: headers.admin, payload: {} })).statusCode, 400);
    const duplicate = await app.inject({ method: 'POST', url: '/api/v1/document-types', headers: headers.admin, payload: { name: 'UPDATED TEST PERMIT' } });
    assert.equal(duplicate.statusCode, 409, duplicate.body);

    const submitted = await app.inject({ method: 'POST', url: '/api/v1/requests', headers: headers.resident,
      payload: { documentTypeId: serviceId, purpose: 'Apply for a permit' } });
    assert.equal(submitted.statusCode, 201, submitted.body);
    const requestId = submitted.json().data.id;
    assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/document-types/${serviceId}`, headers: headers.admin })).statusCode, 204);
    assert.equal((await app.inject({ url: `/api/v1/document-types/${serviceId}` })).statusCode, 404);
    const hidden = await app.inject({ url: '/api/v1/document-types' });
    assert.equal(hidden.json().data.some((item: { id: string }) => item.id === serviceId), false);
    assert.equal((await app.inject({ url: '/api/v1/document-types?includeInactive=true' })).statusCode, 401);
    assert.equal((await app.inject({ url: '/api/v1/document-types?includeInactive=true', headers: headers.resident })).statusCode, 403);
    const included = await app.inject({ url: '/api/v1/document-types?includeInactive=true', headers: headers.admin });
    assert.equal(included.statusCode, 200, included.body);
    assert.equal(included.json().data.find((item: { id: string }) => item.id === serviceId).isActive, false);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/requests', headers: headers.resident,
      payload: { documentTypeId: serviceId, purpose: 'Should be refused' } })).statusCode, 404);
    const original = await app.inject({ url: `/api/v1/requests/${requestId}`, headers: headers.resident });
    assert.equal(original.statusCode, 200, original.body);
    assert.equal(original.json().data.feeCentavos, 12500);
    assert.equal(db.get('SELECT COUNT(*) AS count FROM document_types WHERE id = ?', serviceId)!.count, 1);
  } finally { await app.close(); }
});

test('catalog pagination gives stable disjoint pages and validates numeric limits', async () => {
  const { app } = await fixture();
  try {
    const first = await app.inject({ url: '/api/v1/document-types?page=1&limit=2' });
    const second = await app.inject({ url: '/api/v1/document-types?page=2&limit=2' });
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(second.statusCode, 200, second.body);
    assert.deepEqual(first.json().pagination, { page: 1, limit: 2, total: 3, totalPages: 2 });
    assert.equal(second.json().data.length, 1);
    assert.equal(new Set([...first.json().data, ...second.json().data].map(item => item.id)).size, 3);
    for (const invalid of ['limit=101', 'page=0', 'page=1.5', 'limit=oops']) {
      assert.equal((await app.inject({ url: `/api/v1/document-types?${invalid}` })).statusCode, 400);
    }
  } finally { await app.close(); }
});

test('summary reports respect inclusive UTC dates and deny resident access', async () => {
  const { app, db, headers } = await fixture();
  try {
    const fixtures = [
      ['2026-11-19T23:59:59.999Z', 'barangay-clearance', 'pending'],
      ['2026-11-20T00:00:00.000Z', 'barangay-clearance', 'processing'],
      ['2026-11-20T23:59:59.999Z', 'certificate-of-residency', 'released'],
      ['2026-11-21T00:00:00.000Z', 'certificate-of-residency', 'rejected'],
    ];
    for (const [createdAt, documentTypeId, status] of fixtures) {
      const result = await app.inject({ method: 'POST', url: '/api/v1/requests', headers: headers.resident,
        payload: { documentTypeId, purpose: 'Report date boundary fixture' } });
      assert.equal(result.statusCode, 201, result.body);
      db.run('UPDATE requests SET created_at = ?, status = ? WHERE id = ?', createdAt, status, result.json().data.id);
    }
    assert.equal((await app.inject({ url: '/api/v1/reports/summary', headers: headers.resident })).statusCode, 403);
    assert.equal((await app.inject({ url: '/api/v1/reports/summary' })).statusCode, 401);
    const summary = await app.inject({ url: '/api/v1/reports/summary?from=2026-11-20&to=2026-11-20', headers: headers.staff });
    assert.equal(summary.statusCode, 200, summary.body);
    assert.equal(summary.json().data.totalRequests, 2);
    assert.deepEqual(summary.json().data.byStatus, [{ status: 'processing', count: 1 }, { status: 'released', count: 1 }]);
    assert.equal(summary.json().data.byDocumentType.reduce((sum: number, item: { count: number }) => sum + item.count, 0), 2);
    assert.deepEqual(summary.json().data.currentUsers, { total: 4, residents: 2, staff: 1, admins: 1, active: 4 });
    const list = await app.inject({ url: '/api/v1/requests?createdFrom=2026-11-20T00:00:00.000Z&createdTo=2026-11-20T23:59:59.999Z', headers: headers.staff });
    assert.equal(list.json().pagination.total, summary.json().data.totalRequests);
    const empty = await app.inject({ url: '/api/v1/reports/summary?from=2026-11-22', headers: headers.admin });
    assert.equal(empty.json().data.totalRequests, 0);
    assert.deepEqual(empty.json().data.byStatus, []);
    for (const invalid of ['from=2026-11-21&to=2026-11-20', 'from=2026-02-30', 'from=no-date']) {
      assert.equal((await app.inject({ url: `/api/v1/reports/summary?${invalid}`, headers: headers.staff })).statusCode, 400);
    }
  } finally { await app.close(); }
});

test('notifications are owner-scoped and read marking preserves the original timestamp', async () => {
  const { app, db, config, ids, headers } = await fixture();
  try {
    notify({ db, config }, ids.resident, null, 'Resident notification');
    notify({ db, config }, ids.resident, null, 'Second resident notification');
    notify({ db, config }, ids.otherResident, null, 'Private notification for another resident');
    const own = await app.inject({ url: '/api/v1/notifications?limit=1', headers: headers.resident });
    assert.equal(own.statusCode, 200, own.body);
    assert.equal(own.json().pagination.total, 2);
    assert.equal(own.json().unreadCount, 2);
    const notificationId = own.json().data[0].id;
    const denied = await app.inject({ method: 'PATCH', url: `/api/v1/notifications/${notificationId}/read`, headers: headers.otherResident });
    assert.equal(denied.statusCode, 404, denied.body);
    const read = await app.inject({ method: 'PATCH', url: `/api/v1/notifications/${notificationId}/read`, headers: headers.resident });
    assert.equal(read.statusCode, 200, read.body);
    assert.equal(read.json().data.status, 'read');
    const repeated = await app.inject({ method: 'PATCH', url: `/api/v1/notifications/${notificationId}/read`, headers: headers.resident });
    assert.equal(repeated.json().data.readAt, read.json().data.readAt);
    const unread = await app.inject({ url: '/api/v1/notifications?status=unread', headers: headers.resident });
    assert.equal(unread.json().pagination.total, 1);
    assert.equal(unread.json().unreadCount, 1);
    assert.equal(unread.body.includes('Private notification'), false);
    const admin = await app.inject({ url: '/api/v1/notifications', headers: headers.admin });
    assert.equal(admin.json().pagination.total, 0);
  } finally { await app.close(); }
});

test('audit history is admin-only, filtered, redacted, and immutable in the database', async () => {
  const { app, db, config, ids, headers } = await fixture();
  try {
    audit({ db, config }, ids.admin, 'test.changed', 'test', 'record-a', { name: 'public metadata', nested: { accessToken: 'should-not-leak', password: 'should-not-leak' } });
    audit({ db, config }, ids.staff, 'test.changed', 'test', 'record-b', { field: 'address' });
    audit({ db, config }, ids.admin, 'different.action', 'user', ids.resident);
    for (const role of ['resident', 'staff'] as const) assert.equal((await app.inject({ url: '/api/v1/audit-logs', headers: headers[role] })).statusCode, 403);
    const logs = await app.inject({ url: `/api/v1/audit-logs?action=test.changed&actorId=${ids.admin}&limit=1`, headers: headers.admin });
    assert.equal(logs.statusCode, 200, logs.body);
    assert.equal(logs.json().pagination.total, 1);
    assert.equal(logs.json().data[0].entityId, 'record-a');
    assert.equal(logs.json().data[0].metadata.name, 'public metadata');
    assert.equal(logs.body.includes('should-not-leak'), false);
    assert.equal(logs.json().data[0].metadata.nested.accessToken, '[REDACTED]');
    const logId = logs.json().data[0].id;
    assert.throws(() => db.run('UPDATE audit_logs SET action = ? WHERE id = ?', 'tampered', logId), /immutable/);
    assert.throws(() => db.run('DELETE FROM audit_logs WHERE id = ?', logId), /immutable/);
    assert.equal(db.get('SELECT action FROM audit_logs WHERE id = ?', logId)!.action, 'test.changed');
  } finally { await app.close(); }
});
