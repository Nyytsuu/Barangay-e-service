import { Db } from '../db.ts';
const db = new Db(process.env.DATABASE_PATH ?? './data/barangay.sqlite');
console.log('Database migrations applied.');
db.close();
