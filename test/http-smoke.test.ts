import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';

test('health and configured CORS/security headers work over a real local HTTP listener', async () => {
  const config = readConfig({NODE_ENV:'test',DATABASE_PATH:':memory:',JWT_SECRET:'http-test-signing-key-'.repeat(4),CORS_ORIGINS:'http://localhost:5173'});
  const app = await buildApp({config,logger:false});
  try {
    const address = await app.listen({host:'127.0.0.1',port:0});
    const response = await fetch(`${address}/health`,{headers:{Origin:'http://localhost:5173'}});
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{status:'ok'});
    assert.equal(response.headers.get('access-control-allow-origin'),'http://localhost:5173');
    assert.equal(response.headers.get('x-content-type-options'),'nosniff');
    assert.equal(response.headers.get('cache-control'),'no-store');
    const deniedOrigin = await fetch(`${address}/health`,{headers:{Origin:'https://untrusted.example'}});
    assert.equal(deniedOrigin.headers.get('access-control-allow-origin'),null);
    await deniedOrigin.arrayBuffer();
    const protectedResponse = await fetch(`${address}/api/v1/auth/me`);
    assert.equal(protectedResponse.status,401);
    await protectedResponse.arrayBuffer();
  } finally { await app.close(); }
});
