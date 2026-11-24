import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FastifySchema } from 'fastify';

export class ApiError extends Error {
  readonly statusCode: number; readonly code: string;
  constructor(statusCode: number, code: string, message: string) { super(message); this.statusCode = statusCode; this.code = code; }
}
export const id = () => randomUUID();
export const now = () => new Date().toISOString();
export const parse = <T extends z.ZodType>(schema: T, input: unknown): z.infer<T> => schema.parse(input);
// HTTP query parameters arrive as strings. Describe that input explicitly so
// Fastify's strict JSON validation and Zod's numeric conversion agree.
const queryInteger = z.union([z.string().regex(/^[0-9]+$/), z.number().int()]);
export const paginationSchema = z.object({
  page: queryInteger.pipe(z.coerce.number<string | number>().int().min(1)).default(1),
  limit: queryInteger.pipe(z.coerce.number<string | number>().int().min(1).max(100)).default(20),
});
export function pageResult<T>(data: T[], total: number, page: number, limit: number) {
  return { data, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) } };
}
export function routeSchema(tag: string, summary: string, opts: {body?:z.ZodType;querystring?:z.ZodType;params?:z.ZodType;public?:boolean} = {}): FastifySchema {
  const schema: FastifySchema = { tags: [tag], summary, security: opts.public ? [] : [{bearerAuth:[]}] };
  for (const key of ['body','querystring','params'] as const) if (opts[key]) {
    // Runtime validation uses Zod. This schema describes the same input to API clients.
    schema[key] = z.toJSONSchema(opts[key], { target: 'draft-7', io: 'input', unrepresentable: 'any' });
  }
  return schema;
}
