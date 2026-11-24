import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import { Db } from '../src/db.ts';
import { hashPassword } from '../src/security.ts';
import { id, now } from '../src/lib.ts';

test('exported Postman workflow executes all 33 requests and response scripts against an isolated database', async () => {
  const collection = JSON.parse(readFileSync('docs/postman/Barangay.postman_collection.json', 'utf8'));
  const environment = JSON.parse(readFileSync('docs/postman/Demo.postman_environment.json', 'utf8'));
  const vars = new Map<string,string>(environment.values.map((item: any) => [item.key,item.value]));
  const db = new Db(':memory:');
  const config = readConfig({ NODE_ENV:'test',DATABASE_PATH:':memory:',JWT_SECRET:'postman-validation-secret-'.repeat(3) });
  const hash = await hashPassword('BarangayDemo2026!');
  for (const role of ['staff','admin']) db.run('INSERT INTO users(id,email,password_hash,full_name,role,created_at,updated_at) VALUES (?,?,?,?,?,?,?)', id(), `${role}@example.test`, hash, `Test ${role}`, role, now(), now());
  const app = await buildApp({config,db,logger:false,rateLimit:false});
  const replace = (value: string) => value.replace(/\{\{(\w+)\}\}/g, (_match,key) => { assert.ok(vars.has(key), `Unresolved variable ${key}`); return vars.get(key)!; });
  try {
    for (const item of collection.item) {
      const pm: any = { collectionVariables: { set: (key: string,value: unknown) => vars.set(key,String(value)) },
        test: (name: string, callback: () => void) => { try { callback(); } catch (error) { throw new Error(`${item.name}: ${name}`, {cause:error}); } } };
      for (const event of item.event.filter((e: any) => e.listen === 'prerequest')) runInNewContext(event.script.exec.join('\n'), {pm}, {timeout:1000});
      const headers: Record<string,string> = Object.fromEntries(item.request.header.map((h: any) => [h.key,h.value]));
      if (item.request.auth.type === 'bearer') headers.authorization = `Bearer ${replace(item.request.auth.bearer[0].value)}`;
      const url = new URL(replace(item.request.url));
      const response = await app.inject({method:item.request.method,url:url.pathname+url.search,headers,
        ...(item.request.body ? {payload:replace(item.request.body.raw)} : {})});
      pm.response = {code:response.statusCode,json:()=>response.json(),to:{have:{status:(expected:number)=>assert.equal(response.statusCode,expected,response.body)}}};
      for (const event of item.event.filter((e: any) => e.listen === 'test')) runInNewContext(event.script.exec.join('\n'), {pm}, {timeout:1000});
    }
    assert.equal(collection.item.length,33);
  } finally { await app.close(); }
});
