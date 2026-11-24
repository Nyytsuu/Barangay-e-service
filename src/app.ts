import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import jwt from '@fastify/jwt';
import swagger from '@fastify/swagger';
import { ZodError } from 'zod';
import { Db } from './db.ts';
import { readConfig, type Config } from './config.ts';
import { ApiError } from './lib.ts';
import { enrichOpenApi } from './openapi.ts';
import { registerAuthRoutes } from './routes/auth.ts';
import { registerUserRoutes } from './routes/users.ts';
import { registerCatalogRoutes } from './routes/catalog.ts';
import { registerRequestRoutes } from './routes/requests.ts';
import { registerAttachmentRoutes } from './routes/attachments.ts';
import { registerNotificationRoutes } from './routes/notifications.ts';
import { registerReportRoutes } from './routes/reports.ts';
import { startDeliveryWorker } from './delivery.ts';
import { registerFrontendRoutes } from './routes/frontend.ts';

export async function buildApp(options: { config?: Config; db?: Db; logger?: boolean; rateLimit?: boolean; deliveryWorker?: boolean } = {}) {
  const config = options.config ?? readConfig();
  const db = options.db ?? new Db(config.databasePath);
  const ctx = { db, config };
  const app = Fastify({
    logger: options.logger === false ? false : { level: 'info', redact: ['req.headers.authorization','req.headers.cookie','res.headers["set-cookie"]'] },
    bodyLimit: 8 * 1024 * 1024, requestTimeout: 30_000, connectionTimeout: 10_000,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, useDefaults: false } },
    trustProxy: false,
  });
  app.decorateRequest('actor');
  let stopWorker: (() => Promise<void>) | undefined;
  app.addHook('onListen', async () => {
    if (options.deliveryWorker && (config.delivery.emailEnabled || config.delivery.smsEnabled)) {
      stopWorker = startDeliveryWorker(ctx, () => app.log.error('Notification worker could not process the queue.'));
    }
  });
  app.addHook('onClose', async () => { await stopWorker?.(); db.close(); });
  app.addHook('onSend', async (_request, reply, payload) => { reply.header('Cache-Control','no-store'); return payload; });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) return reply.code(error.statusCode).send({ error: { code:error.code, message:error.message, requestId:request.id } });
    if (error instanceof ZodError) return reply.code(400).send({ error: {code:'VALIDATION_ERROR',message:'Invalid request data.',details:error.issues.map(i=>({path:i.path.join('.'),message:i.message})),requestId:request.id} });
    const err = error as Error & { statusCode?: number; validation?: unknown; code?: string };
    if (err.validation) return reply.code(400).send({error:{code:'VALIDATION_ERROR',message:err.message,requestId:request.id}});
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) return reply.code(err.statusCode).send({error:{code:err.code ?? 'BAD_REQUEST',message:err.message,requestId:request.id}});
    if (err.message?.includes('UNIQUE constraint failed')) return reply.code(409).send({error:{code:'CONFLICT',message:'This record already exists.',requestId:request.id}});
    request.log.error({err}, 'Request failed');
    return reply.code(500).send({error:{code:'INTERNAL_ERROR',message:'An unexpected error occurred.',requestId:request.id}});
  });
  app.setNotFoundHandler((_request,reply)=>reply.code(404).send({error:{code:'NOT_FOUND',message:'Endpoint not found.'}}));
  try {
    await app.register(helmet);
    await app.register(cors,{origin:config.corsOrigins,credentials:false,methods:['GET','POST','PATCH','DELETE','OPTIONS'],allowedHeaders:['Content-Type','Authorization']});
    await app.register(rateLimit,{global:options.rateLimit !== false,max:150,timeWindow:'1 minute'});
    await app.register(jwt,{
      secret:config.jwtSecret,
      sign:{algorithm:'HS256',iss:'barangay-api',aud:'barangay-client'},
      verify:{algorithms:['HS256'],allowedIss:'barangay-api',allowedAud:'barangay-client'},
    });
    await app.register(swagger,{openapi:{info:{title:'Barangay E-Service and Request Management API',version:'1.0.0'},components:{securitySchemes:{bearerAuth:{type:'http',scheme:'bearer',bearerFormat:'JWT'}}}}});
    app.get('/health',{schema:{tags:['System'],summary:'Database readiness',security:[]}},async()=>{
      db.get('SELECT 1'); return {status:'ok'};
    });
    app.get('/openapi.json',{schema:{hide:true}},async()=>enrichOpenApi(app.swagger()));
    registerAuthRoutes(app,ctx);
    registerUserRoutes(app,ctx);
    registerCatalogRoutes(app,ctx);
    registerRequestRoutes(app,ctx);
    registerAttachmentRoutes(app,ctx);
    registerNotificationRoutes(app,ctx);
    registerReportRoutes(app,ctx);
    registerFrontendRoutes(app);
    await app.ready();
    return app;
  } catch (error) { await app.close(); throw error; }
}
