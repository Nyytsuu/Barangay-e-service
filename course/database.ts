import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { entities } from './entities.js';

export function databaseOptions() {
  const database = process.env.MYSQL_DATABASE || 'barangay_course';
  if (!/^[a-zA-Z0-9_]+$/.test(database)) throw new Error('Invalid MYSQL_DATABASE.');
  return { type:'mysql' as const, host:process.env.MYSQL_HOST || '127.0.0.1',port:Number(process.env.MYSQL_PORT || 3307),
    username:process.env.MYSQL_USER || 'barangay',password:process.env.MYSQL_PASSWORD || '',database,
    entities,synchronize:false,timezone:'Z',charset:'utf8mb4',logging:false,extra:{connectionLimit:5} };
}
export const createDataSource = () => new DataSource(databaseOptions());
