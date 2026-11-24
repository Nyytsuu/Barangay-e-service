import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, type Context } from '../context.ts';
import { ApiError, id, now, pageResult, paginationSchema, parse, routeSchema } from '../lib.ts';
import { requireRoles } from '../security.ts';

const identifierSchema = z.object({ id: z.string().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/) }).strict();
const listSchema = paginationSchema.extend({
  includeInactive: z.enum(['true', 'false']).default('false'),
});
const documentTypeFields = z.object({
  name: z.string().trim().min(3).max(150),
  description: z.string().trim().max(5000),
  requirements: z.array(z.string().trim().min(1).max(500)).max(25),
  feeCentavos: z.number().int().min(0).max(100_000_000),
  processingDays: z.number().int().min(0).max(365),
  isActive: z.boolean(),
}).strict();
const documentTypeSchema = documentTypeFields.extend({
  description: documentTypeFields.shape.description.default(''),
  requirements: documentTypeFields.shape.requirements.default([]),
  feeCentavos: documentTypeFields.shape.feeCentavos.default(0),
  processingDays: documentTypeFields.shape.processingDays.default(3),
  isActive: documentTypeFields.shape.isActive.default(true),
});
const updateSchema = documentTypeFields.partial().refine(
  (value) => Object.keys(value).length > 0, 'Provide at least one field to update.',
);

function documentType(row: Record<string, any>) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    requirements: JSON.parse(row.requirements_json),
    feeCentavos: row.fee_centavos,
    processingDays: row.processing_days,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function registerCatalogRoutes(app: FastifyInstance, ctx: Context) {
  const admin = requireRoles(ctx, 'admin');

  app.get('/api/v1/document-types', {
    schema: routeSchema('Document types', 'List available barangay document services', {
      querystring: listSchema, public: true,
    }),
    preHandler: async (request) => {
      const query = parse(listSchema, request.query);
      if (query.includeInactive === 'true') await admin(request);
    },
  }, async (request) => {
    const query = parse(listSchema, request.query);
    const where = query.includeInactive === 'true' ? '' : 'WHERE is_active = 1';
    const total = ctx.db.get(`SELECT COUNT(*) AS count FROM document_types ${where}`)!.count;
    const rows = ctx.db.all(`SELECT * FROM document_types ${where} ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?`,
      query.limit, (query.page - 1) * query.limit);
    return pageResult(rows.map(documentType), total, query.page, query.limit);
  });

  app.get('/api/v1/document-types/:id', {
    schema: routeSchema('Document types', 'Get an available document service', {
      params: identifierSchema, public: true,
    }),
  }, async (request) => {
    const { id: documentTypeId } = parse(identifierSchema, request.params);
    const row = ctx.db.get('SELECT * FROM document_types WHERE id = ? AND is_active = 1', documentTypeId);
    if (!row) throw new ApiError(404, 'DOCUMENT_TYPE_NOT_FOUND', 'Document service not found.');
    return { data: documentType(row) };
  });

  app.post('/api/v1/document-types', {
    preHandler: admin,
    schema: routeSchema('Document types', 'Create a document service (admin)', { body: documentTypeSchema }),
  }, async (request, reply) => {
    const input = parse(documentTypeSchema, request.body);
    const documentTypeId = id();
    const timestamp = now();
    ctx.db.transaction(() => {
      if (ctx.db.get('SELECT id FROM document_types WHERE name = ? COLLATE NOCASE', input.name)) {
        throw new ApiError(409, 'DOCUMENT_TYPE_EXISTS', 'A document service with this name already exists.');
      }
      ctx.db.run(`INSERT INTO document_types
        (id, name, description, requirements_json, fee_centavos, processing_days, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      documentTypeId, input.name, input.description, JSON.stringify(input.requirements), input.feeCentavos,
      input.processingDays, Number(input.isActive), timestamp, timestamp);
      audit(ctx, request.actor!.id, 'document_type.created', 'document_type', documentTypeId, { name: input.name });
    });
    return reply.code(201).send({ data: documentType(ctx.db.get('SELECT * FROM document_types WHERE id = ?', documentTypeId)!) });
  });

  app.patch('/api/v1/document-types/:id', {
    preHandler: admin,
    schema: routeSchema('Document types', 'Update a document service (admin)', {
      params: identifierSchema, body: updateSchema,
    }),
  }, async (request) => {
    const { id: documentTypeId } = parse(identifierSchema, request.params);
    const input = parse(updateSchema, request.body);
    ctx.db.transaction(() => {
      const row = ctx.db.get('SELECT * FROM document_types WHERE id = ?', documentTypeId);
      if (!row) throw new ApiError(404, 'DOCUMENT_TYPE_NOT_FOUND', 'Document service not found.');
      if (input.name !== undefined && ctx.db.get(
        'SELECT id FROM document_types WHERE name = ? COLLATE NOCASE AND id <> ?', input.name, documentTypeId,
      )) throw new ApiError(409, 'DOCUMENT_TYPE_EXISTS', 'A document service with this name already exists.');
      ctx.db.run(`UPDATE document_types SET name = ?, description = ?, requirements_json = ?,
        fee_centavos = ?, processing_days = ?, is_active = ?, updated_at = ? WHERE id = ?`,
      input.name ?? row.name, input.description ?? row.description,
      input.requirements === undefined ? row.requirements_json : JSON.stringify(input.requirements),
      input.feeCentavos ?? row.fee_centavos, input.processingDays ?? row.processing_days,
      input.isActive === undefined ? row.is_active : Number(input.isActive), now(), documentTypeId);
      audit(ctx, request.actor!.id, 'document_type.updated', 'document_type', documentTypeId,
        { fields: Object.keys(input) });
    });
    return { data: documentType(ctx.db.get('SELECT * FROM document_types WHERE id = ?', documentTypeId)!) };
  });

  app.delete('/api/v1/document-types/:id', {
    preHandler: admin,
    schema: routeSchema('Document types', 'Deactivate a document service while preserving existing requests (admin)', {
      params: identifierSchema,
    }),
  }, async (request, reply) => {
    const { id: documentTypeId } = parse(identifierSchema, request.params);
    ctx.db.transaction(() => {
      const row = ctx.db.get('SELECT id, is_active FROM document_types WHERE id = ?', documentTypeId);
      if (!row) throw new ApiError(404, 'DOCUMENT_TYPE_NOT_FOUND', 'Document service not found.');
      if (row.is_active) {
        ctx.db.run('UPDATE document_types SET is_active = 0, updated_at = ? WHERE id = ?', now(), documentTypeId);
        audit(ctx, request.actor!.id, 'document_type.deactivated', 'document_type', documentTypeId);
      }
    });
    return reply.code(204).send();
  });
}
