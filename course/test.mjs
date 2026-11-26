import 'reflect-metadata';
import assert from 'node:assert/strict';
import {request as httpsRequest} from 'node:https';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {hash,compare} from 'bcryptjs';
import newman from 'newman';
import mysql from 'mysql2/promise';
import {createDataSource} from '../course-dist/database.js';
import {Staff,Resident,DocumentRequest,RequestAttachment,AuditEvent,Notification,EmailDelivery} from '../course-dist/entities.js';
import {bootstrap} from '../course-dist/main.js';
import {AuthService} from '../course-dist/auth.js';
import {EmailWorker} from '../course-dist/email.js';
import {collection} from './postman.mjs';
// This database is exclusively disposable test data; never drop a configured live database.
process.env.MYSQL_DATABASE='barangay_course_test';
process.env.COURSE_JWT_SECRET=randomBytes(48).toString('hex');
process.env.COURSE_EMAIL_ENABLED='false';
const password=randomBytes(24).toString('base64url');
let db=await createDataSource().initialize(),app;
const evidence={executedAt:new Date().toISOString(),database:'MySQL',requests:0,assertions:0,failures:[],checks:[]};
try {
  assert.equal(db.options.database,'barangay_course_test');
  await db.dropDatabase();
  const restore=await mysql.createConnection({host:process.env.MYSQL_HOST||'127.0.0.1',port:Number(process.env.MYSQL_PORT||3307),user:process.env.MYSQL_USER||'barangay',password:process.env.MYSQL_PASSWORD,database:'barangay_course_test',multipleStatements:true});
  try {await restore.query(readFileSync('submission/Barangay_MySQL.sql','utf8'));}finally{await restore.end();}
  assert.equal((await db.driver.createSchemaBuilder().log()).upQueries.length,0,'SQL export must match every TypeORM entity');
  evidence.checks.push('Submitted SQL export restores successfully and matches TypeORM metadata');
  const runners=Array.from({length:5},()=>db.createQueryRunner());
  try {
    await Promise.all(runners.map(r=>r.connect()));
    for(const runner of runners) {
      assert.equal((await runner.query('SELECT @@session.time_zone AS zone'))[0].zone,'+00:00');
      await runner.query("SET SESSION time_zone = '+08:00'");
    }
  } finally {await Promise.all(runners.map(r=>r.release()));}
  assert.equal((await db.query('SELECT @@session.time_zone AS zone'))[0].zone,'+00:00');
  evidence.checks.push('Every pooled MySQL connection uses UTC, including after session reuse');
  await db.getRepository(Staff).save({fullName:'Test Administrator',email:'admin@example.test',passwordHash:await hash(password,12),role:'Admin'});
  app=await bootstrap(0);
  const port=app.getHttpServer().address().port;
  const result=await new Promise((resolve,reject)=>newman.run({collection,reporters:[],sslExtraCaCerts:'certs/localhost-cert.pem',envVar:[{key:'baseUrl',value:`https://localhost:${port}/api/v1`},{key:'adminEmail',value:'admin@example.test'},{key:'adminPassword',value:password}]},(err,summary)=>err?reject(err):resolve(summary)));
  evidence.requests=result.run.stats.requests.total;
  evidence.assertions=result.run.stats.assertions.total;
  evidence.failures=result.run.failures.map(f=>({name:f.source?.name||f.error?.test,message:f.error?.message}));
  assert.equal(evidence.failures.length,0,JSON.stringify(evidence.failures,null,2));
  const wanted=['Administrator login','Create document type','Read document type','Update document type','Delete document type','Protected route requires JWT'];
  const traces=result.run.executions.filter(x=>wanted.includes(x.item.name)).map(x=>{
    let response=x.response?.stream?.toString()||'';
    try {const json=JSON.parse(response);if(json.accessToken)json.accessToken='[REDACTED: JWT]';response=JSON.stringify(json,null,2);}catch{}
    return {name:x.item.name,method:x.request.method,path:x.request.url.getPath(),status:x.response.code,response};
  });
  mkdirSync('docs/evidence',{recursive:true});writeFileSync('docs/evidence/api-responses.json',JSON.stringify(traces,null,2)+'\n');
  const resident=await db.getRepository(Resident).createQueryBuilder('r').addSelect('r.passwordHash').where('r.isActive=true').getOneOrFail();
  assert.match(resident.passwordHash,/^\$2[aby]\$12\$/); assert(await compare('CourseTestPassword2026!',resident.passwordHash));
  evidence.checks.push('Passwords stored as bcrypt cost 12, never plaintext');
  assert((await db.query("SELECT COUNT(*) AS n FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()"))[0].n>=5);
  evidence.checks.push('MySQL foreign keys enforce ERD relationships');
  const request=await db.getRepository(DocumentRequest).findOneByOrFail({residentId:resident.residentId,status:'Claimed'});
  const inRun=value=>value.getTime()>=Date.parse(evidence.executedAt)-1000&&value.getTime()<=Date.now()+1000;
  assert(inRun(request.requestedAt),'Request timestamp must represent the actual UTC instant');
  for(const record of await db.getRepository(RequestAttachment).find())assert(inRun(record.uploadedAt));
  const auditRows=await db.getRepository(AuditEvent).find();assert(auditRows.length>0);
  for(const record of auditRows)assert(inRun(record.recordedAt));
  evidence.checks.push('Request, attachment and audit timestamps match actual elapsed UTC time');
  const requestId=request.requestId;
  await db.destroy(); db=await createDataSource().initialize();
  assert.equal((await db.getRepository(DocumentRequest).findOneByOrFail({requestId})).status,'Claimed');
  evidence.checks.push('Records persist after closing and reopening database connection');
  const ca=readFileSync('certs/localhost-cert.pem');
  async function call(path,method='GET',body,token) {
    return new Promise((resolve,reject)=>{
      const req=httpsRequest(`https://localhost:${port}/api/v1${path}`,{ca,method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})}},res=>{let text='';res.on('data',b=>text+=b);res.on('end',()=>resolve({status:res.statusCode,body:text?JSON.parse(text):null}));});
      req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
    });
  }
  const login=await call('/auth/login','POST',{email:'admin@example.test',password,role:'Admin'});assert.equal(login.status,200);
  const token=login.body.accessToken, auth=app.get(AuthService),claims=auth.jwt.decode(token);
  const expired=await auth.jwt.signAsync({sub:claims.sub,jti:claims.jti,role:'Admin'},{expiresIn:-1});
  const badIssuer=await auth.jwt.signAsync({sub:claims.sub,jti:claims.jti,role:'Admin'},{issuer:'wrong-issuer'});
  const badAudience=await auth.jwt.signAsync({sub:claims.sub,jti:claims.jti,role:'Admin'},{audience:'wrong-client'});
  for(const invalid of [expired,badIssuer,badAudience,token.slice(0,-4)+'xxxx'])assert.equal((await call('/auth/me','GET',undefined,invalid)).status,401);
  evidence.checks.push('Expired, wrong issuer, wrong audience and tampered JWTs return 401');
  let limited=false;
  for(let i=0;i<12;i++)if((await call('/auth/login','POST',{email:'nobody@example.test',password:'wrong-password'})).status===429){limited=true;break;}
  assert(limited); assert(await db.getRepository(AuditEvent).countBy({action:'security.denied.429'}));
  evidence.checks.push('Repeated login attempts return 429 and write security audit');
  evidence.checks.push('HTTPS certificate and hostname verification enabled throughout tests');
  process.env.COURSE_EMAIL_ENABLED='true';process.env.RESEND_API_KEY='test-only';process.env.EMAIL_FROM='test@example.test';
  let deliveries=0;
  const worker=app.get(EmailWorker);
  const provider=async()=>{deliveries++;return new Response(JSON.stringify({id:'test-provider-id'}),{status:200,headers:{'content-type':'application/json'}});};
  await worker.dispatch(provider);const count=deliveries;assert(count>0);
  await worker.dispatch(provider);assert.equal(deliveries,count);
  const uncertain=await db.getRepository(Notification).save({requestId,message:'Test timeout',deliveryStatus:'Pending',sentAt:null});
  await worker.dispatch(async()=>{throw new Error('simulated timeout');});
  assert.equal((await db.getRepository(EmailDelivery).findOneByOrFail({notificationId:uncertain.notificationId})).state,'Unknown');
  await worker.dispatch(provider);assert.equal(deliveries,count);
  evidence.checks.push('Email provider acceptance recorded; duplicate and uncertain sends not retried (mock provider, no real mail)');
  console.log(JSON.stringify(evidence,null,2));
} finally {
  mkdirSync('docs/evidence',{recursive:true});writeFileSync('docs/evidence/course-tests.json',JSON.stringify(evidence,null,2)+'\n');
  if(app)await app.close();if(db.isInitialized)await db.destroy();
}
