import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Context } from '../context.ts';
import { audit } from '../context.ts';
import { ApiError, id, now, parse, routeSchema } from '../lib.ts';
import { authenticate } from '../security.ts';
import { getAccessibleRequest, requestIdSchema, type RequestRow } from './requests.ts';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil(MAX_FILE_BYTES / 3) * 4;
const attachmentParams = requestIdSchema.extend({ attachmentId: z.uuid() }).strict();
const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(180).regex(/^[^/\\\u0000-\u001f\u007f]+$/, 'A filename must not contain paths or control characters')
    .refine(name => name !== '.' && name !== '..', 'Invalid filename')
    .refine(name => { try { encodeURIComponent(name); return true; } catch { return false; } }, 'A filename must contain valid Unicode'),
  contentType: z.enum(['application/pdf', 'image/png', 'image/jpeg']),
  // Do not repeat a capture/group for each quartet: multi-megabyte input can
  // overflow the JavaScript RegExp stack. The round-trip check below enforces
  // canonical padding after this linear character/length check.
  contentBase64: z.string().min(4).max(MAX_BASE64_LENGTH)
    .refine(value => value.length % 4 === 0 && !/[^A-Za-z0-9+/=]/.test(value), 'Expected standard base64 file content'),
}).strict();

function assertEditable(row: RequestRow, actor: { id: string; role: string }) {
  const allowed = actor.role === 'resident' ? row.status === 'pending' : ['pending', 'processing'].includes(row.status);
  if (!allowed) throw new ApiError(409, 'ATTACHMENTS_LOCKED', 'Attachments are locked at the current request status.');
  if (actor.role === 'staff' && row.processed_by_staff_id && row.processed_by_staff_id !== actor.id) {
    throw new ApiError(403, 'ASSIGNED_TO_ANOTHER_STAFF', 'Only the assigned staff member or an administrator can modify attachments.');
  }
}

function attachmentMetadata(row: Record<string, any>) {
  return { id: row.id, requestId: row.request_id, uploadedBy: row.uploaded_by, fileName: row.file_name,
    contentType: row.content_type, byteSize: row.byte_size, createdAt: row.created_at };
}

function validateSignature(contentType: string, content: Buffer) {
  const valid = contentType === 'application/pdf' ? content.subarray(0, 5).equals(Buffer.from('%PDF-'))
    : contentType === 'image/png' ? content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : content.length >= 3 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff;
  if (!valid) throw new ApiError(400, 'FILE_TYPE_MISMATCH', 'The file signature does not match its declared content type.');
}

export function registerAttachmentRoutes(app: FastifyInstance, ctx: Context) {
  app.get('/api/v1/requests/:id/attachments', {
    preHandler: authenticate(ctx), schema: routeSchema('Attachments', 'List private attachment metadata', { params: requestIdSchema }),
  }, async request => {
    const { id: requestId } = parse(requestIdSchema, request.params);
    getAccessibleRequest(ctx, request.actor, requestId);
    const rows = ctx.db.all('SELECT id, request_id, uploaded_by, file_name, content_type, byte_size, created_at FROM request_attachments WHERE request_id = ? ORDER BY created_at, rowid', requestId);
    return { data: rows.map(attachmentMetadata) };
  });

  app.post('/api/v1/requests/:id/attachments', {
    preHandler: authenticate(ctx), bodyLimit: MAX_BASE64_LENGTH + 4096,
    schema: routeSchema('Attachments', 'Upload one PDF, PNG, or JPEG (base64, maximum 5 MiB; 10 per request)', { params: requestIdSchema, body: uploadSchema }),
  }, async (request, reply) => {
    const { id: requestId } = parse(requestIdSchema, request.params);
    // Authorize before parsing or decoding a potentially large upload.
    assertEditable(getAccessibleRequest(ctx, request.actor, requestId), request.actor);
    const input = parse(uploadSchema, request.body);
    const content = Buffer.from(input.contentBase64, 'base64');
    if (!content.length || content.length > MAX_FILE_BYTES) throw new ApiError(413, 'FILE_TOO_LARGE', 'Files must be between 1 byte and 5 MiB.');
    if (content.toString('base64') !== input.contentBase64) throw new ApiError(400, 'INVALID_BASE64', 'File content must use canonical base64 encoding.');
    validateSignature(input.contentType, content);
    const result = ctx.db.transaction(() => {
      assertEditable(getAccessibleRequest(ctx, request.actor, requestId), request.actor);
      const count = ctx.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM request_attachments WHERE request_id = ?', requestId)!.count;
      if (count >= 10) throw new ApiError(409, 'ATTACHMENT_LIMIT', 'A request can contain at most 10 attachments.');
      const attachmentId = id();
      const createdAt = now();
      ctx.db.run('INSERT INTO request_attachments (id, request_id, uploaded_by, file_name, content_type, byte_size, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        attachmentId, requestId, request.actor.id, input.fileName, input.contentType, content.length, content, createdAt);
      audit(ctx, request.actor.id, 'attachment.created', 'request', requestId, { attachmentId, contentType: input.contentType, byteSize: content.length });
      return { id: attachmentId, requestId, uploadedBy: request.actor.id, fileName: input.fileName, contentType: input.contentType, byteSize: content.length, createdAt };
    });
    return reply.code(201).send({ data: result });
  });

  app.get('/api/v1/requests/:id/attachments/:attachmentId', {
    preHandler: authenticate(ctx), schema: routeSchema('Attachments', 'Download a private attachment', { params: attachmentParams }),
  }, async (request, reply) => {
    const params = parse(attachmentParams, request.params);
    getAccessibleRequest(ctx, request.actor, params.id);
    const attachment = ctx.db.get('SELECT * FROM request_attachments WHERE id = ? AND request_id = ?', params.attachmentId, params.id);
    if (!attachment) throw new ApiError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found');
    const fallback = String(attachment.file_name).replace(/[^A-Za-z0-9._-]/g, '_') || 'attachment';
    return reply.header('Content-Disposition', `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(attachment.file_name)}`)
      .header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'private, no-store')
      .type(attachment.content_type).send(Buffer.from(attachment.content));
  });

  app.delete('/api/v1/requests/:id/attachments/:attachmentId', {
    preHandler: authenticate(ctx), schema: routeSchema('Attachments', 'Remove an attachment before approval', { params: attachmentParams }),
  }, async (request, reply) => {
    const params = parse(attachmentParams, request.params);
    ctx.db.transaction(() => {
      assertEditable(getAccessibleRequest(ctx, request.actor, params.id), request.actor);
      const attachment = ctx.db.get('SELECT id, uploaded_by FROM request_attachments WHERE id = ? AND request_id = ?', params.attachmentId, params.id);
      if (!attachment) throw new ApiError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found');
      if (request.actor.role === 'resident' && attachment.uploaded_by !== request.actor.id) throw new ApiError(403, 'FORBIDDEN', 'You can only remove your own attachments.');
      ctx.db.run('DELETE FROM request_attachments WHERE id = ? AND request_id = ?', params.attachmentId, params.id);
      audit(ctx, request.actor.id, 'attachment.deleted', 'request', params.id, { attachmentId: params.attachmentId });
    });
    return reply.code(204).send();
  });
}
