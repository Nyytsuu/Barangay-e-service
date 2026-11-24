import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Context } from '../context.ts';
import { audit, notify } from '../context.ts';
import { ApiError, id, now, pageResult, paginationSchema, parse, routeSchema } from '../lib.ts';
import { authenticate, requireRoles } from '../security.ts';

export const requestStatusSchema = z.enum([
  'pending', 'processing', 'approved', 'ready_for_pickup', 'released', 'rejected', 'cancelled',
]);
type RequestStatus = z.infer<typeof requestStatusSchema>;
export interface RequestRow {
  id: string;
  reference: string;
  resident_id: string;
  document_type_id: string;
  processed_by_staff_id: string | null;
  purpose: string;
  details_json: string;
  resident_snapshot_json: string;
  service_snapshot_json: string;
  fee_centavos: number;
  status: RequestStatus;
  version: number;
  created_at: string;
  updated_at: string;
}

export const requestIdSchema = z.object({ id: z.uuid() }).strict();
const documentTypeIdSchema = z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/);
const createSchema = z.object({
  documentTypeId: documentTypeIdSchema,
  purpose: z.string().trim().min(3).max(1000),
  details: z.record(z.string().min(1).max(100), z.union([
    z.string().max(2000), z.number().finite(), z.boolean(), z.null(),
  ])).refine(value => Object.keys(value).length <= 30, 'At most 30 detail fields are allowed').default({}),
}).strict();
const listSchema = paginationSchema.extend({
  status: requestStatusSchema.optional(),
  documentTypeId: documentTypeIdSchema.optional(),
  residentId: z.uuid().optional(),
  staffId: z.uuid().optional(),
  search: z.string().trim().max(100).optional(),
  createdFrom: z.iso.datetime().optional(),
  createdTo: z.iso.datetime().optional(),
}).strict();
const statusSchema = z.object({
  status: requestStatusSchema,
  version: z.number().int().positive(),
  note: z.string().trim().min(1).max(2000).optional(),
}).strict();
const assignmentSchema = z.object({ staffId: z.uuid().nullable(), version: z.number().int().positive() }).strict();
const commentSchema = z.object({ body: z.string().trim().min(1).max(3000), isInternal: z.boolean().default(false) }).strict();
const commentListSchema = paginationSchema.strict();

const transitions: Record<RequestStatus, readonly RequestStatus[]> = {
  pending: ['processing', 'rejected'],
  processing: ['approved', 'rejected'],
  approved: ['ready_for_pickup'],
  ready_for_pickup: ['released'],
  released: [], rejected: [], cancelled: [],
};

/** Every nested endpoint uses the same ownership check. Return 404 to avoid leaking IDs. */
export function getAccessibleRequest(ctx: Context, actor: { id: string; role: string }, requestId: string): RequestRow {
  const row = ctx.db.get<RequestRow>('SELECT * FROM requests WHERE id = ?', requestId);
  if (!row || (actor.role === 'resident' && row.resident_id !== actor.id)) {
    throw new ApiError(404, 'REQUEST_NOT_FOUND', 'Request not found');
  }
  return row;
}

export function serializeRequest(row: RequestRow) {
  return {
    id: row.id, reference: row.reference, residentId: row.resident_id,
    documentTypeId: row.document_type_id, processedByStaffId: row.processed_by_staff_id,
    purpose: row.purpose, details: JSON.parse(row.details_json),
    residentSnapshot: JSON.parse(row.resident_snapshot_json),
    serviceSnapshot: JSON.parse(row.service_snapshot_json), feeCentavos: row.fee_centavos,
    status: row.status, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function assertVersion(row: RequestRow, expected: number) {
  if (row.version !== expected) throw new ApiError(409, 'VERSION_CONFLICT', 'The request changed. Reload it and retry with its current version.');
}

function assertAssignedStaff(row: RequestRow, actor: { id: string; role: string }) {
  if (actor.role === 'staff' && row.processed_by_staff_id && row.processed_by_staff_id !== actor.id) {
    throw new ApiError(403, 'ASSIGNED_TO_ANOTHER_STAFF', 'Only the assigned staff member or an administrator can change this request.');
  }
}

function history(ctx: Context, row: RequestRow, actorId: string, status: RequestStatus, note: string | null) {
  ctx.db.run('INSERT INTO request_history (id, request_id, actor_id, from_status, to_status, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id(), row.id, actorId, row.status, status, note, now());
}

export function registerRequestRoutes(app: FastifyInstance, ctx: Context) {
  app.post('/api/v1/requests', {
    preHandler: requireRoles(ctx, 'resident'),
    schema: routeSchema('Requests', 'Submit a document request', { body: createSchema }),
  }, async (request, reply) => {
    const input = parse(createSchema, request.body);
    const result = ctx.db.transaction(() => {
      const service = ctx.db.get('SELECT * FROM document_types WHERE id = ? AND is_active = 1', input.documentTypeId);
      if (!service) throw new ApiError(404, 'DOCUMENT_TYPE_NOT_FOUND', 'An active document type was not found.');
      const resident = ctx.db.get('SELECT id, full_name, email, phone, address FROM users WHERE id = ?', request.actor.id)!;
      const requestId = id();
      const createdAt = now();
      const reference = `BRGY-${createdAt.slice(0, 4)}-${randomBytes(6).toString('hex').toUpperCase()}`;
      const residentSnapshot = { id: resident.id, fullName: resident.full_name, email: resident.email, phone: resident.phone, address: resident.address };
      const serviceSnapshot = {
        id: service.id, name: service.name, description: service.description,
        requirements: JSON.parse(service.requirements_json), feeCentavos: service.fee_centavos,
        processingDays: service.processing_days,
      };
      ctx.db.run(`INSERT INTO requests
        (id, reference, resident_id, document_type_id, purpose, details_json, resident_snapshot_json,
         service_snapshot_json, fee_centavos, status, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?)`,
      requestId, reference, request.actor.id, input.documentTypeId, input.purpose,
      JSON.stringify(input.details), JSON.stringify(residentSnapshot), JSON.stringify(serviceSnapshot),
      service.fee_centavos, createdAt, createdAt);
      ctx.db.run(`INSERT INTO request_history
        (id, request_id, actor_id, from_status, to_status, note, created_at)
        VALUES (?, ?, ?, NULL, 'pending', ?, ?)`, id(), requestId, request.actor.id, 'Request submitted', createdAt);
      notify(ctx, request.actor.id, requestId, `Your request ${reference} has been submitted.`);
      audit(ctx, request.actor.id, 'request.created', 'request', requestId, { documentTypeId: input.documentTypeId, reference });
      return serializeRequest(ctx.db.get<RequestRow>('SELECT * FROM requests WHERE id = ?', requestId)!);
    });
    return reply.code(201).send({ data: result });
  });

  app.get('/api/v1/requests', {
    preHandler: authenticate(ctx), schema: routeSchema('Requests', 'List accessible document requests', { querystring: listSchema }),
  }, async request => {
    const query = parse(listSchema, request.query);
    const createdFrom = query.createdFrom ? new Date(query.createdFrom).toISOString() : undefined;
    const createdTo = query.createdTo ? new Date(query.createdTo).toISOString() : undefined;
    if (createdFrom && createdTo && createdFrom > createdTo) {
      throw new ApiError(400, 'INVALID_DATE_RANGE', 'createdFrom must be no later than createdTo.');
    }
    const clauses: string[] = [];
    const args: (string | number)[] = [];
    if (request.actor.role === 'resident') {
      if (query.residentId && query.residentId !== request.actor.id) throw new ApiError(403, 'FORBIDDEN', 'You can only list your own requests.');
      clauses.push('resident_id = ?'); args.push(request.actor.id);
    } else if (query.residentId) { clauses.push('resident_id = ?'); args.push(query.residentId); }
    if (query.status) { clauses.push('status = ?'); args.push(query.status); }
    if (query.documentTypeId) { clauses.push('document_type_id = ?'); args.push(query.documentTypeId); }
    if (query.staffId) { clauses.push('processed_by_staff_id = ?'); args.push(query.staffId); }
    if (query.search) { clauses.push("reference LIKE ? ESCAPE '\\'"); args.push(`%${query.search.replace(/[\\%_]/g, '\\$&')}%`); }
    if (createdFrom) { clauses.push('created_at >= ?'); args.push(createdFrom); }
    if (createdTo) { clauses.push('created_at <= ?'); args.push(createdTo); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = ctx.db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM requests ${where}`, ...args)!.count;
    const rows = ctx.db.all<RequestRow>(`SELECT * FROM requests ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      ...args, query.limit, (query.page - 1) * query.limit);
    return pageResult(rows.map(serializeRequest), total, query.page, query.limit);
  });

  app.get('/api/v1/requests/:id', {
    preHandler: authenticate(ctx), schema: routeSchema('Requests', 'Read a request and its status history', { params: requestIdSchema }),
  }, async request => {
    const { id: requestId } = parse(requestIdSchema, request.params);
    const row = getAccessibleRequest(ctx, request.actor, requestId);
    const entries = ctx.db.all('SELECT id, actor_id, from_status, to_status, note, created_at FROM request_history WHERE request_id = ? ORDER BY created_at, rowid', requestId);
    return { data: { ...serializeRequest(row), history: entries.map(entry => ({
      id: entry.id, actorId: entry.actor_id, fromStatus: entry.from_status, toStatus: entry.to_status,
      note: entry.note, createdAt: entry.created_at,
    })) } };
  });

  app.patch('/api/v1/requests/:id/status', {
    preHandler: authenticate(ctx),
    schema: routeSchema('Requests', 'Advance a request or cancel an owned pending request', { params: requestIdSchema, body: statusSchema }),
  }, async request => {
    const { id: requestId } = parse(requestIdSchema, request.params);
    const input = parse(statusSchema, request.body);
    const result = ctx.db.transaction(() => {
      const row = getAccessibleRequest(ctx, request.actor, requestId);
      assertVersion(row, input.version);
      if (request.actor.role === 'resident') {
        if (input.status !== 'cancelled' || row.status !== 'pending') {
          throw new ApiError(403, 'FORBIDDEN_TRANSITION', 'Residents can only cancel their own pending requests.');
        }
      } else {
        assertAssignedStaff(row, request.actor);
        if (!transitions[row.status].includes(input.status)) {
          throw new ApiError(409, 'INVALID_STATUS_TRANSITION', `A ${row.status} request cannot become ${input.status}.`);
        }
        if (input.status === 'rejected' && (!input.note || input.note.length < 3)) {
          throw new ApiError(400, 'REJECTION_REASON_REQUIRED', 'Provide a rejection reason of at least three characters.');
        }
      }
      const staffId = request.actor.role === 'resident' ? row.processed_by_staff_id : (row.processed_by_staff_id ?? request.actor.id);
      const changed = ctx.db.run(`UPDATE requests SET status = ?, processed_by_staff_id = ?, version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?`, input.status, staffId, now(), requestId, input.version);
      if (Number(changed.changes) !== 1) throw new ApiError(409, 'VERSION_CONFLICT', 'The request changed. Reload it before retrying.');
      history(ctx, row, request.actor.id, input.status, input.note ?? null);
      notify(ctx, row.resident_id, requestId, `Request ${row.reference} is now ${input.status.replaceAll('_', ' ')}.${input.note ? ` ${input.note}` : ''}`);
      audit(ctx, request.actor.id, 'request.status_changed', 'request', requestId, { from: row.status, to: input.status });
      return serializeRequest(ctx.db.get<RequestRow>('SELECT * FROM requests WHERE id = ?', requestId)!);
    });
    return { data: result };
  });

  app.patch('/api/v1/requests/:id/assignment', {
    preHandler: requireRoles(ctx, 'staff', 'admin'),
    schema: routeSchema('Requests', 'Assign an active request to a staff member', { params: requestIdSchema, body: assignmentSchema }),
  }, async request => {
    const { id: requestId } = parse(requestIdSchema, request.params);
    const input = parse(assignmentSchema, request.body);
    return { data: ctx.db.transaction(() => {
      const row = getAccessibleRequest(ctx, request.actor, requestId);
      assertVersion(row, input.version);
      if (['released', 'rejected', 'cancelled'].includes(row.status)) throw new ApiError(409, 'REQUEST_CLOSED', 'Closed requests cannot be reassigned.');
      if (request.actor.role === 'staff' && (input.staffId !== request.actor.id || (row.processed_by_staff_id && row.processed_by_staff_id !== request.actor.id))) {
        throw new ApiError(403, 'FORBIDDEN_ASSIGNMENT', 'Staff can only claim unassigned requests or requests already assigned to them.');
      }
      if (input.staffId && !ctx.db.get("SELECT id FROM users WHERE id = ? AND role IN ('staff', 'admin') AND is_active = 1", input.staffId)) {
        throw new ApiError(400, 'INVALID_STAFF', 'The assigned user must be an active staff member or administrator.');
      }
      const changed = ctx.db.run('UPDATE requests SET processed_by_staff_id = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?',
        input.staffId, now(), requestId, input.version);
      if (Number(changed.changes) !== 1) throw new ApiError(409, 'VERSION_CONFLICT', 'The request changed. Reload it before retrying.');
      audit(ctx, request.actor.id, 'request.assigned', 'request', requestId, { staffId: input.staffId });
      if (input.staffId && input.staffId !== request.actor.id) notify(ctx, input.staffId, requestId, `Request ${row.reference} has been assigned to you.`);
      return serializeRequest(ctx.db.get<RequestRow>('SELECT * FROM requests WHERE id = ?', requestId)!);
    }) };
  });

  app.get('/api/v1/requests/:id/comments', {
    preHandler: authenticate(ctx),
    schema: routeSchema('Requests', 'List request comments; internal notes are staff-only', { params: requestIdSchema, querystring: commentListSchema }),
  }, async request => {
    const { id: requestId } = parse(requestIdSchema, request.params);
    getAccessibleRequest(ctx, request.actor, requestId);
    const query = parse(commentListSchema, request.query);
    const visibility = request.actor.role === 'resident' ? 'AND c.is_internal = 0' : '';
    const total = ctx.db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM request_comments c WHERE c.request_id = ? ${visibility}`, requestId)!.count;
    const rows = ctx.db.all(`SELECT c.*, u.full_name AS author_name FROM request_comments c JOIN users u ON u.id = c.author_id
      WHERE c.request_id = ? ${visibility} ORDER BY c.created_at, c.rowid LIMIT ? OFFSET ?`, requestId, query.limit, (query.page - 1) * query.limit);
    return pageResult(rows.map(row => ({ id: row.id, requestId: row.request_id, authorId: row.author_id,
      authorName: row.author_name, body: row.body, isInternal: Boolean(row.is_internal), createdAt: row.created_at })), total, query.page, query.limit);
  });

  app.post('/api/v1/requests/:id/comments', {
    preHandler: authenticate(ctx),
    schema: routeSchema('Requests', 'Add a resident-visible comment or internal staff note', { params: requestIdSchema, body: commentSchema }),
  }, async (request, reply) => {
    const { id: requestId } = parse(requestIdSchema, request.params);
    const input = parse(commentSchema, request.body);
    if (input.isInternal && request.actor.role === 'resident') throw new ApiError(403, 'FORBIDDEN', 'Residents cannot create internal staff notes.');
    const data = ctx.db.transaction(() => {
      const row = getAccessibleRequest(ctx, request.actor, requestId);
      const commentId = id();
      const createdAt = now();
      ctx.db.run('INSERT INTO request_comments (id, request_id, author_id, body, is_internal, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        commentId, requestId, request.actor.id, input.body, Number(input.isInternal), createdAt);
      if (!input.isInternal && request.actor.id !== row.resident_id) notify(ctx, row.resident_id, requestId, `There is a new comment on request ${row.reference}.`);
      if (request.actor.role === 'resident' && row.processed_by_staff_id) notify(ctx, row.processed_by_staff_id, requestId, `The resident commented on request ${row.reference}.`);
      audit(ctx, request.actor.id, 'request.comment_added', 'request', requestId, { commentId, isInternal: input.isInternal });
      return { id: commentId, requestId, authorId: request.actor.id, body: input.body, isInternal: input.isInternal, createdAt };
    });
    return reply.code(201).send({ data });
  });
}
