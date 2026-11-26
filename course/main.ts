import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { createAppModule } from './app.module.js';
import { BarangayRepository } from './repository.js';

export async function bootstrap(port=Number(process.env.COURSE_PORT||3443)) {
  const key=process.env.TLS_KEY||'certs/localhost-key.pem';const cert=process.env.TLS_CERT||'certs/localhost-cert.pem';
  const app=await NestFactory.create<NestExpressApplication>(createAppModule(),{httpsOptions:{key:readFileSync(key),cert:readFileSync(cert)},bodyParser:true});
  app.useBodyParser('json',{limit:'8mb'});
  app.use(helmet());
  app.use((_req:any,res:any,next:any)=>{res.header('Cache-Control','no-store');next();});
  const repo=app.get(BarangayRepository);
  const handler=async(req:any,res:any)=>{await repo.audit(null,'security.denied.429',`${req.method} ${req.path}`).catch(()=>console.error('Rate-limit audit unavailable.'));res.status(429).json({success:false,statusCode:429,message:'Request could not be completed.',errors:['Too many requests. Try again later.'],timestamp:new Date().toISOString()});};
  app.use('/api/v1/auth/login',rateLimit({windowMs:60_000,limit:10,standardHeaders:true,legacyHeaders:false,handler}));
  app.use('/api/v1/residents',rateLimit({windowMs:60_000,limit:60,standardHeaders:true,legacyHeaders:false,handler}));
  app.use(rateLimit({windowMs:60_000,limit:150,standardHeaders:true,legacyHeaders:false,handler}));
  app.useStaticAssets(resolve('course/public'));
  app.enableShutdownHooks();
  await app.listen(port,'127.0.0.1');
  const address=app.getHttpServer().address();
  console.log(`Course API ready at https://localhost:${address&&typeof address==='object'?address.port:port}/api/v1`);
  return app;
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/main.js')) bootstrap().catch(()=>{console.error('Course server could not start. Check MySQL, .env.course and TLS files.');process.exitCode=1;});
