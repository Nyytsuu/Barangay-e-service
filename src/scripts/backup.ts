import { backup } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Db } from '../db.ts';
const db = new Db(process.env.DATABASE_PATH ?? './data/barangay.sqlite');
mkdirSync('./backups', { recursive: true });
const destination = resolve('backups', `barangay-${new Date().toISOString().replace(/[:.]/g,'-')}.sqlite`);
try { await backup(db.connection,destination); console.log(`Database and attachments backed up to ${destination}`); }
finally { db.close(); }
