import { writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { buildApp } from '../app.ts';
import { readConfig } from '../config.ts';
import { enrichOpenApi } from '../openapi.ts';
const config = readConfig({NODE_ENV:'test',DATABASE_PATH:':memory:',JWT_SECRET:randomBytes(48).toString('hex')});
const app = await buildApp({config,logger:false});
try { mkdirSync('docs',{recursive:true}); writeFileSync('docs/openapi.json',JSON.stringify(enrichOpenApi(app.swagger()),null,2)+'\n'); console.log('Exported docs/openapi.json'); }
finally { await app.close(); }
