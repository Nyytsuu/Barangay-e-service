import type { Db } from './db.ts';
import type { Config } from './config.ts';
import { id, now } from './lib.ts';
import { enqueueNotification } from './delivery.ts';

export interface Context { db: Db; config: Config }
export function audit(ctx: Context, actorId: string | null, action: string, entityType: string, entityId: string, metadata: unknown = {}) {
  ctx.db.run('INSERT INTO audit_logs(id,actor_id,action,entity_type,entity_id,metadata_json,created_at) VALUES (?,?,?,?,?,?,?)',
    id(), actorId, action, entityType, entityId, JSON.stringify(metadata), now());
}
export function notify(ctx: Context, userId: string, requestId: string | null, message: string) {
  const notificationId = id();
  ctx.db.run('INSERT INTO notifications(id,user_id,request_id,message,created_at) VALUES (?,?,?,?,?)',notificationId,userId,requestId,message,now());
  enqueueNotification(ctx,notificationId,userId);
}
