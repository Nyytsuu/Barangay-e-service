import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { migrations } from './migrations.ts';

export class Db {
  readonly connection: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
    this.connection = new DatabaseSync(path, { timeout: 5000, enableForeignKeyConstraints: true });
    this.connection.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    this.migrate();
  }
  get<T = Record<string, any>>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.connection.prepare(sql).get(...params) as T | undefined;
  }
  all<T = Record<string, any>>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.connection.prepare(sql).all(...params) as T[];
  }
  run(sql: string, ...params: SQLInputValue[]) { return this.connection.prepare(sql).run(...params); }
  transaction<T>(fn: () => T): T {
    this.connection.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      if (result instanceof Promise) throw new Error('Database transactions must be synchronous');
      this.connection.exec('COMMIT');
      return result;
    } catch (error) { this.connection.exec('ROLLBACK'); throw error; }
  }
  private migrate() {
    this.connection.exec('CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
    for (const migration of migrations) this.transaction(() => {
      if (this.get('SELECT version FROM schema_migrations WHERE version=?', migration.version)) return;
      this.connection.exec(migration.sql);
      this.run('INSERT INTO schema_migrations VALUES (?,?)', migration.version, new Date().toISOString());
    });
  }
  close() { this.connection.close(); }
}
