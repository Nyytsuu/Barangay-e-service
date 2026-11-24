import { z } from 'zod';
import { readConfig } from '../config.ts';
import { audit } from '../context.ts';
import { Db } from '../db.ts';
import { id, now } from '../lib.ts';
import { emailSchema, fullNameSchema, passwordSchema } from '../routes/auth.ts';
import { hashPassword } from '../security.ts';

let db: Db | undefined;
try {
  const config = readConfig();
  const input = z.object({
    email: emailSchema, password: passwordSchema, fullName: fullNameSchema,
  }).parse({
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
    fullName: process.env.ADMIN_FULL_NAME ?? 'Barangay Administrator',
  });
  db = new Db(config.databasePath);
  if (db.get("SELECT id FROM users WHERE role = 'admin' AND is_active = 1")) {
    throw new Error('An active administrator already exists. Use its account to manage users.');
  }
  const passwordHash = await hashPassword(input.password);
  const administratorId = id();
  const timestamp = now();
  const database = db;
  database.transaction(() => {
    if (database.get("SELECT id FROM users WHERE role = 'admin' AND is_active = 1")) {
      throw new Error('An active administrator already exists.');
    }
    if (database.get('SELECT id FROM users WHERE email = ?', input.email)) {
      throw new Error('ADMIN_EMAIL belongs to an existing account; choose another email.');
    }
    database.run(`INSERT INTO users
      (id, email, password_hash, full_name, phone, address, role, is_active, verified_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, '', 'admin', 1, NULL, ?, ?)`,
    administratorId, input.email, passwordHash, input.fullName, timestamp, timestamp);
    audit({ db: database, config }, administratorId, 'administrator.provisioned', 'user', administratorId);
  });
  console.log('First administrator created. Remove ADMIN_PASSWORD from your environment or .env file.');
} catch (error) {
  if (error instanceof z.ZodError) {
    console.error('Administrator setup failed:', error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  } else {
    console.error('Administrator setup failed:', error instanceof Error ? error.message : 'Unknown error');
  }
  process.exitCode = 1;
} finally {
  db?.close();
}
