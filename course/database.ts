import 'reflect-metadata';
import { DataSource } from 'typeorm';
import mysql, { type PoolOptions } from 'mysql2';
import { entities } from './entities.js';

// timezone:'Z' controls JavaScript conversion only. Set the server session too,
// so CURRENT_TIMESTAMP defaults are UTC even when MySQL runs on a Manila host.
const utcDriver = {
  ...mysql,
  createPool(options: PoolOptions) {
    const pool = mysql.createPool(options);
    const acquire = pool.getConnection.bind(pool);
    pool.getConnection = callback => acquire((error, connection) => {
      if (error) return callback(error, connection);
      connection.query("SET SESSION time_zone = '+00:00'", sessionError => {
        if (sessionError) {
          connection.destroy();
          return callback(sessionError, connection);
        }
        callback(null, connection);
      });
    });
    return pool;
  },
};

export function databaseOptions() {
  const database = process.env.MYSQL_DATABASE || 'barangay_course';
  if (!/^[a-zA-Z0-9_]+$/.test(database)) throw new Error('Invalid MYSQL_DATABASE.');
  return { type:'mysql' as const, host:process.env.MYSQL_HOST || '127.0.0.1',port:Number(process.env.MYSQL_PORT || 3307),
    username:process.env.MYSQL_USER || 'barangay',password:process.env.MYSQL_PASSWORD || '',database,
    entities,driver:utcDriver,synchronize:false,timezone:'Z',charset:'utf8mb4',logging:false,extra:{connectionLimit:5} };
}
export const createDataSource = () => new DataSource(databaseOptions());
