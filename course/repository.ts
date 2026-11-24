import { Inject, Injectable } from '@nestjs/common';
import { DataSource, type EntityTarget, type ObjectLiteral } from 'typeorm';
import { AuditEvent } from './entities.js';

@Injectable()
export class BarangayRepository {
  constructor(@Inject(DataSource) readonly database: DataSource) {}
  table<T extends ObjectLiteral>(entity: EntityTarget<T>) { return this.database.getRepository(entity); }
  async audit(subject: string|null, action: string, resource: string) {
    await this.table(AuditEvent).save({subject,action,resource:resource.slice(0,255)});
  }
}
