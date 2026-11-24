type Schema = Record<string, any>;
const string = { type: 'string' };
const integer = { type: 'integer', minimum: 0 };
const boolean = { type: 'boolean' };
const timestamp = { type: 'string', format: 'date-time' };
const uuid = { type: 'string', format: 'uuid' };
const nullable = (schema: Schema) => ({ ...schema, nullable: true });
const array = (items: Schema) => ({ type: 'array', items });
const object = (properties: Schema, required = Object.keys(properties)): Schema => ({ type: 'object', properties, required, additionalProperties: false });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const envelope = (schema: Schema) => object({ data: schema });
const page = (schema: Schema, extras: Schema = {}) => object({ data: array(schema), pagination: ref('Pagination'), ...extras });

const userFields = {
  id: uuid, email: { type: 'string', format: 'email' }, fullName: string, phone: nullable(string),
  address: string, role: { type: 'string', enum: ['resident', 'staff', 'admin'] }, isActive: boolean,
  verifiedAt: nullable(timestamp), createdAt: timestamp, updatedAt: timestamp,
};
const requestFields = {
  id: uuid, reference: string, residentId: uuid, documentTypeId: string, processedByStaffId: nullable(uuid),
  purpose: string, details: { type: 'object', additionalProperties: true },
  residentSnapshot: object({id:uuid,fullName:string,email:string,phone:nullable(string),address:string}),
  serviceSnapshot: object({id:string,name:string,description:string,requirements:array(string),feeCentavos:integer,processingDays:integer}),
  feeCentavos: integer,
  status: { type: 'string', enum: ['pending','processing','approved','ready_for_pickup','released','rejected','cancelled'] },
  version: { type: 'integer', minimum: 1 }, createdAt: timestamp, updatedAt: timestamp,
};
const commentFields = {id:uuid,requestId:uuid,authorId:uuid,body:string,isInternal:boolean,createdAt:timestamp};
const schemas: Schema = {
  User: object(userFields),
  Login: object({accessToken:string,tokenType:{type:'string',enum:['Bearer']},expiresIn:integer,user:ref('User')}),
  Pagination: object({total:integer,page:{type:'integer',minimum:1},limit:{type:'integer',minimum:1,maximum:100},totalPages:integer}),
  DocumentType: object({id:string,name:string,description:string,requirements:array(string),feeCentavos:integer,processingDays:integer,isActive:boolean,createdAt:timestamp,updatedAt:timestamp}),
  Request: object(requestFields),
  RequestDetail: object({...requestFields,history:array(ref('HistoryEntry'))}),
  HistoryEntry: object({id:uuid,actorId:uuid,fromStatus:nullable(string),toStatus:string,note:nullable(string),createdAt:timestamp}),
  Comment: object({...commentFields,authorName:string},Object.keys(commentFields)),
  Attachment: object({id:uuid,requestId:uuid,uploadedBy:uuid,fileName:string,contentType:{type:'string',enum:['application/pdf','image/png','image/jpeg']},byteSize:integer,createdAt:timestamp}),
  Notification: object({id:uuid,requestId:nullable(uuid),message:string,status:{type:'string',enum:['unread','read']},readAt:nullable(timestamp),createdAt:timestamp}),
  NotificationPreferences: object(Object.fromEntries(['email','sms'].map(channel => [channel,object({available:boolean,destination:nullable(string),verified:boolean,enabled:boolean})]))),
  ContactChallenge: object({challengeId:uuid,expiresAt:timestamp}),
  NotificationDelivery: object({id:uuid,notificationId:nullable(uuid),channel:{type:'string',enum:['email','sms']},
    status:{type:'string',enum:['queued','processing','accepted','failed','unknown','cancelled']},attempts:integer,
    providerId:nullable(string),errorCode:nullable(string),createdAt:timestamp,updatedAt:timestamp,nextAttemptAt:nullable(timestamp)}),
  AuditEntry: object({id:uuid,actorId:nullable(uuid),actorName:nullable(string),action:string,entityType:string,entityId:string,metadata:{},createdAt:timestamp}),
  Summary: object({
    period:object({from:nullable({type:'string',format:'date'}),to:nullable({type:'string',format:'date'}),timezone:{type:'string',enum:['UTC']},field:{type:'string',enum:['request.createdAt']}}),
    totalRequests:integer,byStatus:array(object({status:string,count:integer})),
    byDocumentType:array(object({documentTypeId:string,name:string,count:integer})),
    currentUsers:object({total:integer,residents:integer,staff:integer,admins:integer,active:integer}),
  }),
  Error: object({error:object({code:string,message:string,requestId:string,
    details:array(object({path:string,message:string})),
  },['code','message'])}),
};

function success(method: string, path: string): { status: string; schema?: Schema; binary?: boolean } {
  if (method === 'delete' || path.endsWith('/auth/logout')) return { status: '204' };
  const created = method === 'post' && !path.includes('/auth/login') && !path.includes('/auth/change-password');
  const status = created ? '201' : '200';
  if (path === '/health') return {status,schema:object({status:{type:'string',enum:['ok']}})};
  if (path.endsWith('/auth/login')) return {status,schema:envelope(ref('Login'))};
  if (path.endsWith('/auth/change-password')) return {status,schema:envelope(object({message:string}))};
  if (path.includes('/auth/') || path.includes('/users') || path.includes('/residents')) {
    const collection = method === 'get' && ['/api/v1/users','/api/v1/residents'].includes(path);
    return {status,schema:collection?page(ref('User')):envelope(ref('User'))};
  }
  if (path.includes('/document-types')) return {status,schema:method==='get'&&path==='/api/v1/document-types'?page(ref('DocumentType')):envelope(ref('DocumentType'))};
  if (path.endsWith('/attachments/{attachmentId}')) return {status,binary:true};
  if (path.endsWith('/attachments')) return {status,schema:envelope(method==='get'?array(ref('Attachment')):ref('Attachment'))};
  if (path.endsWith('/comments')) return {status,schema:method==='get'?page(ref('Comment')):envelope(ref('Comment'))};
  if (path.includes('/requests')) {
    if (method==='get'&&path==='/api/v1/requests') return {status,schema:page(ref('Request'))};
    return {status,schema:envelope(ref(method==='get'?'RequestDetail':'Request'))};
  }
  if (path.endsWith('/notifications/preferences') || path.endsWith('/notifications/verification/confirm')) return {status:'200',schema:envelope(ref('NotificationPreferences'))};
  if (path.endsWith('/notifications/verification')) return {status:'201',schema:envelope(ref('ContactChallenge'))};
  if (path.endsWith('/notifications/deliveries')) return {status:'200',schema:page(ref('NotificationDelivery'))};
  if (path.includes('/notifications')) return {status,schema:method==='get'?page(ref('Notification'),{unreadCount:integer}):envelope(ref('Notification'))};
  if (path.endsWith('/reports/summary')) return {status,schema:envelope(ref('Summary'))};
  if (path.endsWith('/audit-logs')) return {status,schema:page(ref('AuditEntry'))};
  throw new Error(`Missing API response contract for ${method} ${path}`);
}

/** Add documentation contracts only; response data is not changed or serialized away. */
export function enrichOpenApi<T extends object>(document: T): T {
  const result = structuredClone(document) as Schema;
  result.components ??= {};
  result.components.schemas = {...result.components.schemas,...schemas};
  const jsonResponse = (description: string, schema: Schema) => ({description,content:{'application/json':{schema}}});
  for (const [path, operations] of Object.entries(result.paths as Schema)) {
    for (const [method, operation] of Object.entries(operations as Schema)) {
      if (!['get','post','patch','delete','put'].includes(method)) continue;
      const op = operation as Schema;
      const response = success(method,path);
      const body = response.binary ? {description:'Private attachment bytes',headers:{'Content-Disposition':{schema:string}},content:Object.fromEntries(
        ['application/pdf','image/png','image/jpeg'].map(type=>[type,{schema:{type:'string',format:'binary'}}]))}
        : response.schema ? jsonResponse(response.status==='201'?'Created':'Successful response',response.schema) : {description:'Successful operation; no response body'};
      op.responses = { [response.status]:body };
      for (const [code,description] of Object.entries({400:'Invalid input',401:'Missing, expired, or revoked token',403:'Insufficient permissions',404:'Record not found',409:'Conflict with current state',413:'Request or attachment too large',429:'Rate limit exceeded',500:'Unexpected server error'})) {
        op.responses[code] = jsonResponse(description,ref('Error'));
      }
      op.operationId ??= `${method}_${path.replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_|_$/g,'')}`;
    }
  }
  // OpenAPI 3.0 has no propertyNames keyword. Keep Zod's documented key
  // constraints in an extension; the server still enforces them at runtime.
  const normalize = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    const node = value as Schema;
    if ('propertyNames' in node) {
      node['x-propertyNames'] = node.propertyNames;
      delete node.propertyNames;
    }
    for (const child of Object.values(node)) normalize(child);
  };
  normalize(result);
  return result as T;
}
