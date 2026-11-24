import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';

test('published API contract covers success codes, private downloads, errors, and response fields', async () => {
  const app = await buildApp({config:readConfig({NODE_ENV:'test',DATABASE_PATH:':memory:',JWT_SECRET:'api-contract-test-secret-'.repeat(3)}),logger:false});
  try {
    const response = await app.inject('/openapi.json');
    assert.equal(response.statusCode,200,response.body);
    const document = response.json();
    const operationIds = new Set();
    for (const operations of Object.values(document.paths) as any[]) {
      for (const operation of Object.values(operations) as any[]) {
        assert.ok(!operationIds.has(operation.operationId),'Operation identifiers must be unique');
        operationIds.add(operation.operationId);
        assert.equal(Object.keys(operation.responses).filter(code=>/^2/.test(code)).length,1);
        assert.ok(operation.responses['400'].content['application/json']);
      }
    }
    assert.ok(document.paths['/api/v1/auth/register'].post.responses['201']);
    assert.deepEqual(document.paths['/api/v1/auth/logout'].post.responses['204'],{description:'Successful operation; no response body'});
    assert.ok(document.paths['/api/v1/requests/{id}/attachments/{attachmentId}'].get.responses['200'].content['application/pdf']);
    const catalog = (await app.inject('/api/v1/document-types')).json();
    const expectedKeys = Object.keys(document.components.schemas.DocumentType.properties).sort();
    assert.deepEqual(Object.keys(catalog.data[0]).sort(),expectedKeys);
    assert.deepEqual(Object.keys(catalog.pagination).sort(),Object.keys(document.components.schemas.Pagination.properties).sort());
    assert.equal(document.components.schemas.User.properties.password,undefined);
    assert.equal(document.components.schemas.User.properties.password_hash,undefined);
    assert.ok(document.paths['/api/v1/notifications/verification'].post.responses['201']);
    assert.ok(document.paths['/api/v1/notifications/verification/confirm'].post.responses['200']);
    assert.equal(document.paths['/api/v1/notifications/preferences'].get.responses['200'].content['application/json'].schema.properties.data.$ref,
      '#/components/schemas/NotificationPreferences');
    assert.equal(document.components.schemas.NotificationDelivery.properties.destination,undefined);
    assert.equal(document.components.schemas.NotificationDelivery.properties.body_encrypted,undefined);
    assert.ok(operationIds.size >= 30);
  } finally { await app.close(); }
});
