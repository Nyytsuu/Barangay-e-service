import { mkdirSync, writeFileSync } from 'node:fs';
const folder = 'docs/postman';
mkdirSync(folder, { recursive: true });
const items: any[] = [];
function request(name: string, method: string, path: string, role = '', body?: object, status = 200, save = '') {
  const raw = JSON.stringify(body, null, 2)?.replace(/"\{\{requestVersion\}\}"/g, '{{requestVersion}}');
  items.push({ name, request: { method, header: body ? [{ key: 'Content-Type', value: 'application/json' }] : [],
    auth: role ? { type: 'bearer', bearer: [{ key: 'token', value: `{{${role}Token}}`, type: 'string' }] } : { type: 'noauth' },
    url: `{{baseUrl}}${path}`, ...(raw ? { body: { mode: 'raw', raw, options: { raw: { language: 'json' } } } } : {}) },
    event: [{ listen: 'test', script: { type: 'text/javascript', exec: [
      `pm.test('Expected HTTP ${status}', function () { pm.response.to.have.status(${status}); });`,
      ...(save ? [`if (pm.response.code === ${status}) { ${save} }`] : []),
    ] } }] });
}
const saveVersion = "pm.collectionVariables.set('requestVersion', pm.response.json().data.version);";
request('01 Health', 'GET', '/health');
request('02 Register a fresh test resident', 'POST', '/api/v1/auth/register', '', { email: '{{residentEmail}}', password: '{{residentPassword}}', fullName: 'Postman Test Resident', address: 'Sample Street, Demo Barangay' }, 201);
items.at(-1).event.unshift({ listen: 'prerequest', script: { type: 'text/javascript', exec: ["pm.collectionVariables.set('residentEmail', 'postman.' + Date.now() + '@example.test');"] } });
request('03 Resident login', 'POST', '/api/v1/auth/login', '', { email: '{{residentEmail}}', password: '{{residentPassword}}' }, 200, "pm.collectionVariables.set('residentToken', pm.response.json().data.accessToken);");
request('04 Resident profile', 'GET', '/api/v1/residents/me', 'resident');
request('05 Update profile', 'PATCH', '/api/v1/residents/me', 'resident', { address: 'Updated Sample Street, Demo Barangay' });
request('06 Document catalog', 'GET', '/api/v1/document-types');
request('07 Submit clearance request', 'POST', '/api/v1/requests', 'resident', { documentTypeId: 'barangay-clearance', purpose: 'Postman workflow demonstration' }, 201,
  "pm.collectionVariables.set('requestId', pm.response.json().data.id);" + saveVersion);
request('08 Read request', 'GET', '/api/v1/requests/{{requestId}}', 'resident');
request('09 Upload sample PDF', 'POST', '/api/v1/requests/{{requestId}}/attachments', 'resident', { fileName: 'postman-sample.pdf', contentType: 'application/pdf', contentBase64: Buffer.from('%PDF-1.4\n% Local test fixture\n%%EOF\n').toString('base64') }, 201,
  "pm.collectionVariables.set('attachmentId', pm.response.json().data.id);");
request('10 List attachments', 'GET', '/api/v1/requests/{{requestId}}/attachments', 'resident');
request('11 Download attachment', 'GET', '/api/v1/requests/{{requestId}}/attachments/{{attachmentId}}', 'resident');
request('12 Remove test attachment', 'DELETE', '/api/v1/requests/{{requestId}}/attachments/{{attachmentId}}', 'resident', undefined, 204);
request('13 Staff login', 'POST', '/api/v1/auth/login', '', { email: '{{staffEmail}}', password: '{{staffPassword}}' }, 200, "pm.collectionVariables.set('staffToken', pm.response.json().data.accessToken);pm.collectionVariables.set('staffId', pm.response.json().data.user.id);");
request('14 Assign request', 'PATCH', '/api/v1/requests/{{requestId}}/assignment', 'staff', { staffId: '{{staffId}}', version: '{{requestVersion}}' }, 200, saveVersion);
for (const [i, status] of ['processing','approved','ready_for_pickup','released'].entries()) {
  request(`${15 + i} Set status ${status}`, 'PATCH', '/api/v1/requests/{{requestId}}/status', 'staff', { status, version: '{{requestVersion}}' }, 200, saveVersion);
}
request('19 Check final request status', 'GET', '/api/v1/requests/{{requestId}}', 'resident');
request('20 Resident notifications', 'GET', '/api/v1/notifications', 'resident');
request('21 Administrator login', 'POST', '/api/v1/auth/login', '', { email: '{{adminEmail}}', password: '{{adminPassword}}' }, 200, "pm.collectionVariables.set('adminToken', pm.response.json().data.accessToken);");
request('22 Create catalog service (CRUD create)', 'POST', '/api/v1/document-types', 'admin', { name: '{{serviceName}}', description: 'Disposable Postman test service', requirements: [], feeCentavos: 0, processingDays: 2 }, 201,
  "pm.collectionVariables.set('serviceId', pm.response.json().data.id);");
items.at(-1).event.unshift({ listen: 'prerequest', script: { type: 'text/javascript', exec: ["pm.collectionVariables.set('serviceName', 'Postman sample service ' + Date.now());"] } });
request('23 Read catalog service (CRUD read)', 'GET', '/api/v1/document-types/{{serviceId}}');
request('24 Update catalog service (CRUD update)', 'PATCH', '/api/v1/document-types/{{serviceId}}', 'admin', { description: 'Updated through Postman', processingDays: 4 });
request('25 Deactivate catalog service (CRUD delete)', 'DELETE', '/api/v1/document-types/{{serviceId}}', 'admin', undefined, 204);
request('26 Deactivated service hidden publicly', 'GET', '/api/v1/document-types/{{serviceId}}', '', undefined, 404);
request('27 Reports', 'GET', '/api/v1/reports/summary', 'staff');
request('28 Reject missing token', 'GET', '/api/v1/auth/me', '', undefined, 401);
request('29 Reject resident admin access', 'GET', '/api/v1/users', 'resident', undefined, 403);
request('30 Resident logout', 'POST', '/api/v1/auth/logout', 'resident', undefined, 204);
request('31 Reject revoked session', 'GET', '/api/v1/auth/me', 'resident', undefined, 401);
request('32 Staff logout', 'POST', '/api/v1/auth/logout', 'staff', undefined, 204);
request('33 Administrator logout', 'POST', '/api/v1/auth/logout', 'admin', undefined, 204);
const collection = { info: { name: 'Barangay - Current API workflow', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  description: 'Tests the current Fastify/SQLite implementation, NOT exact Lab 05 compliance. Run sequentially with the Demo environment and npm run demo. Creates a fresh resident, a request and a service. Catalog DELETE is deactivation. The PDF upload is a byte-signature fixture, not an official certificate. Does not send external email or SMS. Use only test data. Does not cover every API endpoint.' },
  variable: ['residentEmail','residentToken','staffToken','adminToken','staffId','requestId','requestVersion','attachmentId','serviceId','serviceName'].map(key => ({ key, value: '' })), item: items };
writeFileSync(`${folder}/Barangay.postman_collection.json`, JSON.stringify(collection, null, 2) + '\n');
for (const demo of [true,false]) {
  const values = { baseUrl: `http://127.0.0.1:${demo ? 3001 : 3000}`, residentPassword: 'PostmanTestOnly2026!',
    staffEmail: demo ? 'staff@example.test' : '', staffPassword: demo ? 'BarangayDemo2026!' : '',
    adminEmail: demo ? 'admin@example.test' : '', adminPassword: demo ? 'BarangayDemo2026!' : '' };
  writeFileSync(`${folder}/${demo ? 'Demo' : 'Local'}.postman_environment.json`, JSON.stringify({ name: `Barangay ${demo ? 'Demo (disposable)' : 'Local (persistent)'}`,
    values: Object.entries(values).map(([key,value]) => ({ key,value,type:key.endsWith('Password')?'secret':'default',enabled:true })), _postman_variable_scope:'environment' }, null, 2) + '\n');
}
console.log(`Exported ${items.length} requests and two environments to ${folder}.`);
