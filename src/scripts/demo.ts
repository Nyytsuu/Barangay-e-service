import { randomBytes } from 'node:crypto';
import { buildApp } from '../app.ts';
import { readConfig } from '../config.ts';
import { Db } from '../db.ts';
import { hashPassword } from '../security.ts';
import { id, now } from '../lib.ts';

// This separate, local-only demo never opens the real database or enables external messages.
const config = readConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', JWT_SECRET: randomBytes(48).toString('hex'), PORT: '3001' });
const db = new Db(':memory:');
const password = 'BarangayDemo2026!';
const passwordHash = await hashPassword(password);
for (const [role, name] of [['resident', 'Ana Santos'], ['staff', 'Marco Reyes'], ['admin', 'Dana Rivera']] as const) {
  db.run(`INSERT INTO users(id,email,password_hash,full_name,phone,address,role,verified_at,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, id(), `${role}@example.test`, passwordHash, name, null,
    role === 'resident' ? '12 Sample Street, Demo Barangay' : 'Demo Barangay Office', role, now(), now(), now());
}
const app = await buildApp({ config, db, logger: false, rateLimit: false });
const login = async (email: string) => {
  const response = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });
  if (response.statusCode !== 200) throw new Error('Demo setup could not log in.');
  return { authorization: `Bearer ${response.json().data.accessToken}` };
};
const residentHeaders = await login('resident@example.test');
const staffHeaders = await login('staff@example.test');
for (const [documentTypeId, purpose, steps] of [
  ['barangay-clearance', 'Employment requirements', ['processing', 'approved', 'ready_for_pickup']],
  ['certificate-of-residency', 'School enrollment', ['processing']],
  ['certificate-of-indigency', 'Scholarship application', []],
] as const) {
  const created = await app.inject({ method: 'POST', url: '/api/v1/requests', headers: residentHeaders, payload: { documentTypeId, purpose } });
  if (created.statusCode !== 201) throw new Error('Demo setup could not create a request.');
  const request = created.json().data;
  let version = request.version;
  for (const status of steps) {
    const updated = await app.inject({ method: 'PATCH', url: `/api/v1/requests/${request.id}/status`, headers: staffHeaders,
      payload: { status, version, note: 'Sample update for the local demonstration.' } });
    if (updated.statusCode !== 200) throw new Error('Demo setup could not update a request.');
    version = updated.json().data.version;
  }
}
for (const headers of [residentHeaders, staffHeaders]) await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers });
const stop = async () => { await app.close(); process.exitCode = 0; };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  await app.listen({ host: '127.0.0.1', port: 3001 });
  console.log('Demo portal: http://127.0.0.1:3001');
  console.log('Accounts: resident@example.test | staff@example.test | admin@example.test');
  console.log('Demo-only password for all three: BarangayDemo2026!');
  console.log('Sample data disappears when this process stops. Your real database is unchanged. Email/SMS are disabled.');
} catch (error) { await app.close(); console.error(error instanceof Error ? error.message : 'Demo could not start.'); process.exitCode = 1; }
