import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Context } from '../context.ts';
import { pageResult, paginationSchema, parse, routeSchema } from '../lib.ts';
import { requireRoles } from '../security.ts';

const dateFields = { from: z.iso.date().optional(), to: z.iso.date().optional() };
const validPeriod = (value: { from?: string; to?: string }) => !value.from || !value.to || value.from <= value.to;
const summarySchema = z.object(dateFields).strict().refine(validPeriod, 'from must be on or before to.');
const auditSchema = paginationSchema.extend({
  ...dateFields,
  actorId: z.uuid().optional(),
  action: z.string().trim().min(1).max(100).optional(),
  entityType: z.string().trim().min(1).max(100).optional(),
}).refine(validPeriod, 'from must be on or before to.');

function dateConditions(period: { from?: string; to?: string }, column: string) {
  const conditions: string[] = [];
  const parameters: string[] = [];
  if (period.from) {
    conditions.push(`${column} >= ?`);
    parameters.push(`${period.from}T00:00:00.000Z`);
  }
  if (period.to) {
    conditions.push(`${column} <= ?`);
    parameters.push(`${period.to}T23:59:59.999Z`);
  }
  return { conditions, parameters };
}

// Audit entries are written by application code, never from arbitrary client metadata.
// Redaction also prevents future audit producers from accidentally exposing credentials.
function safeMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safeMetadata);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
      /password|token|secret|credential|authorization|cookie|hash/i.test(key) ? '[REDACTED]' : safeMetadata(item),
    ]));
  }
  return value;
}

export function registerReportRoutes(app: FastifyInstance, ctx: Context) {
  app.get('/api/v1/reports/summary', {
    preHandler: requireRoles(ctx, 'staff', 'admin'),
    schema: routeSchema('Reports', 'Request totals by status and service; optional inclusive UTC creation dates (staff/admin)', {
      querystring: summarySchema,
    }),
  }, async (request) => {
    const query = parse(summarySchema, request.query);
    const { conditions, parameters } = dateConditions(query, 'r.created_at');
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const totalRequests = ctx.db.get(`SELECT COUNT(*) AS count FROM requests r ${where}`, ...parameters)!.count;
    const byStatus = ctx.db.all(`SELECT r.status, COUNT(*) AS count FROM requests r ${where}
      GROUP BY r.status ORDER BY r.status`, ...parameters);
    const byDocumentType = ctx.db.all(`SELECT d.id AS document_type_id, d.name, COUNT(*) AS count
      FROM requests r JOIN document_types d ON d.id = r.document_type_id ${where}
      GROUP BY d.id, d.name ORDER BY count DESC, d.name`, ...parameters);
    const users = ctx.db.get(`SELECT COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN role = 'resident' THEN 1 ELSE 0 END), 0) AS residents,
      COALESCE(SUM(CASE WHEN role = 'staff' THEN 1 ELSE 0 END), 0) AS staff,
      COALESCE(SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END), 0) AS admins,
      COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active
      FROM users`)!;
    return {
      data: {
        period: { from: query.from ?? null, to: query.to ?? null, timezone: 'UTC', field: 'request.createdAt' },
        totalRequests,
        byStatus,
        byDocumentType: byDocumentType.map((row) => ({ documentTypeId: row.document_type_id, name: row.name, count: row.count })),
        // User counts are current account totals, independently of the request creation filter.
        currentUsers: users,
      },
    };
  });

  app.get('/api/v1/audit-logs', {
    preHandler: requireRoles(ctx, 'admin'),
    schema: routeSchema('Audit logs', 'List administrative audit history (admin)', { querystring: auditSchema }),
  }, async (request) => {
    const query = parse(auditSchema, request.query);
    const { conditions, parameters } = dateConditions(query, 'a.created_at');
    if (query.actorId) { conditions.push('a.actor_id = ?'); parameters.push(query.actorId); }
    if (query.action) { conditions.push('a.action = ?'); parameters.push(query.action); }
    if (query.entityType) { conditions.push('a.entity_type = ?'); parameters.push(query.entityType); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = ctx.db.get(`SELECT COUNT(*) AS count FROM audit_logs a ${where}`, ...parameters)!.count;
    const rows = ctx.db.all(`SELECT a.*, u.full_name AS actor_name FROM audit_logs a
      LEFT JOIN users u ON u.id = a.actor_id ${where}
      ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`,
    ...parameters, query.limit, (query.page - 1) * query.limit);
    return pageResult(rows.map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      actorName: row.actor_name,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      metadata: safeMetadata(JSON.parse(row.metadata_json)),
      createdAt: row.created_at,
    })), total, query.page, query.limit);
  });
}
