import { Injectable, Inject, NotFoundException, ForbiddenException, ConflictException, BadRequestException } from '@nestjs/common';
import { hash } from 'bcryptjs';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BarangayRepository } from './repository.js';
import { Resident,Staff,DocumentType,DocumentRequest,RequestAttachment,Notification,Session,StoredUpload,AuditEvent,statuses } from './entities.js';
import { type Actor,self,safeResident,safeStaff } from './auth.js';
import * as dto from './dto.js';

@Injectable()
export class BarangayService {
  constructor(@Inject(BarangayRepository) private readonly repo:BarangayRepository) {}
  async resident(actor:Actor,id:number) { self(actor,id); const row=await this.repo.table(Resident).findOneBy({residentId:id,isActive:true}); if(!row) throw new NotFoundException('Resident not found.'); return safeResident(row); }
  async residents(query:unknown) { const {page,limit}=dto.pagination.parse(query); return (await this.repo.table(Resident).find({where:{isActive:true},order:{residentId:'ASC'},skip:(page-1)*limit,take:limit})).map(safeResident); }
  async editResident(actor:Actor,id:number,body:unknown) {
    self(actor,id); await this.resident(actor,id); const input=dto.residentEdit.parse(body);
    await this.repo.database.transaction(async m=>{await m.update(Resident,id,input);if(input.email)await m.delete(Session,{subject:`Resident:${id}`});await m.save(AuditEvent,{subject:actor.subject,action:'resident.updated',resource:`Resident/${id}`});});
    return this.resident(actor,id);
  }
  async deleteResident(actor:Actor,id:number) { await this.resident(actor,id); await this.repo.database.transaction(async m=>{await m.update(Resident,id,{isActive:false});await m.delete(Session,{subject:`Resident:${id}`});}); await this.repo.audit(actor.subject,'resident.deactivated',`Resident/${id}`); }
  async staff(query:unknown) { const {page,limit}=dto.pagination.parse(query); return (await this.repo.table(Staff).find({where:{isActive:true},order:{staffId:'ASC'},skip:(page-1)*limit,take:limit})).map(safeStaff); }
  async createStaff(actor:Actor,body:unknown) { const {password,...input}=dto.staffCreate.parse(body); const row=await this.repo.table(Staff).save({...input,passwordHash:await hash(password,12)});await this.repo.audit(actor.subject,'staff.created',`Staff/${row.staffId}`);return safeStaff(row); }
  async editStaff(actor:Actor,id:number,body:unknown,deactivate=false) {
    const input=deactivate?{isActive:false}:dto.staffEdit.parse(body);
    // Lock every admin row in stable order to serialize concurrent last-admin changes.
    const row=await this.repo.database.transaction(async m=>{
      const admins=await m.getRepository(Staff).createQueryBuilder('s').setLock('pessimistic_write').where("s.role = 'Admin' AND s.isActive = true").orderBy('s.staffId').getMany();
      const user=await m.findOneBy(Staff,{staffId:id,isActive:true}); if(!user) throw new NotFoundException('Staff account not found.');
      if(user.role==='Admin'&&(deactivate||('role' in input&&input.role==='Staff'))&&admins.length<=1) throw new ConflictException('At least one active administrator must remain.');
      Object.assign(user,input); await m.save(user); await m.delete(Session,{subject:`Staff:${id}`});
      await m.save(AuditEvent,{subject:actor.subject,action:deactivate?'staff.deactivated':'staff.updated',resource:`Staff/${id}`});return user;
    });
    return safeStaff(row);
  }
  async types(query:unknown) { const {page,limit}=dto.pagination.parse(query); return this.repo.table(DocumentType).find({where:{isActive:true},select:{documentTypeId:true,documentName:true,description:true},order:{documentTypeId:'ASC'},skip:(page-1)*limit,take:limit}); }
  async type(id:number) { const row=await this.repo.table(DocumentType).findOne({where:{documentTypeId:id,isActive:true},select:{documentTypeId:true,documentName:true,description:true}});if(!row)throw new NotFoundException('Document type not found.');return row; }
  async saveType(actor:Actor,body:unknown,id?:number) { const input=id?dto.documentEdit.parse(body):dto.documentCreate.parse(body); if(id)await this.type(id); const row=await this.repo.table(DocumentType).save({...(id?{documentTypeId:id}:{}),...input});await this.repo.audit(actor.subject,id?'document-type.updated':'document-type.created',`DocumentType/${row.documentTypeId}`);return this.type(row.documentTypeId); }
  async deleteType(actor:Actor,id:number) { await this.type(id);await this.repo.table(DocumentType).update(id,{isActive:false});await this.repo.audit(actor.subject,'document-type.deactivated',`DocumentType/${id}`); }
  async request(actor:Actor,id:number) { const row=await this.repo.table(DocumentRequest).findOneBy({requestId:id});if(!row)throw new NotFoundException('Request not found.'); self(actor,row.residentId);return row; }
  async requests(actor:Actor,query:unknown) {
    const input=dto.pagination.extend({status:z.enum(statuses).optional()}).parse(query);
    return this.repo.table(DocumentRequest).find({where:{...(actor.role==='Resident'?{residentId:actor.id}:{}),...(input.status?{status:input.status}:{})},order:{requestId:'DESC'},skip:(input.page-1)*input.limit,take:input.limit});
  }
  async createRequest(actor:Actor,body:unknown) {
    const {documentTypeId}=dto.requestCreate.parse(body);await this.type(documentTypeId);
    const row=await this.repo.database.transaction(async m=>{
      const row=await m.save(DocumentRequest,m.create(DocumentRequest,{residentId:actor.id,documentTypeId,processedByStaffId:null,status:'Pending'}));
      await m.save(Notification,m.create(Notification,{requestId:row.requestId,message:'Your document request was received.',sentAt:null,deliveryStatus:'Pending'}));
      await m.save(AuditEvent,m.create(AuditEvent,{subject:actor.subject,action:'request.created',resource:`DocumentRequest/${row.requestId}`})); return row;
    }); return row;
  }
  async updateRequest(actor:Actor,id:number,body:unknown,replace=false) {
    const input=replace?dto.requestReplace.parse(body):dto.requestStatus.parse(body);
    return this.repo.database.transaction(async m=>{
      const row=await m.getRepository(DocumentRequest).findOne({where:{requestId:id},lock:{mode:'pessimistic_write'}});if(!row)throw new NotFoundException('Request not found.');
      if(actor.role==='Resident')throw new ForbiddenException('Only staff can process requests.');
      const allowed:Record<string,string[]>={Pending:['Approved','Rejected'],Approved:['Ready','Rejected'],Ready:['Claimed'],Claimed:[],Rejected:[]};
      if(row.status!==input.status&&!allowed[row.status].includes(input.status))throw new ConflictException('Invalid status transition.');
      if(replace) {
        const data=input as z.infer<typeof dto.requestReplace>;
        if(['Claimed','Rejected'].includes(row.status))throw new ConflictException('A closed request cannot be replaced.');
        if(!await m.findOneBy(Resident,{residentId:data.residentId,isActive:true})||!await m.findOneBy(DocumentType,{documentTypeId:data.documentTypeId,isActive:true}))throw new NotFoundException('Resident or document type not found.');
        if(data.processedByStaffId!==null&&!await m.findOneBy(Staff,{staffId:data.processedByStaffId,isActive:true}))throw new NotFoundException('Staff not found.');
        Object.assign(row,data);
      } else { row.status=input.status;row.processedByStaffId=actor.id; }
      await m.save(row);
      await m.save(Notification,m.create(Notification,{requestId:id,message:`Request status: ${row.status}.`,sentAt:null,deliveryStatus:'Pending'}));
      await m.save(AuditEvent,m.create(AuditEvent,{subject:actor.subject,action:replace?'request.replaced':'request.status.changed',resource:`DocumentRequest/${id}/${row.status}`}));
      return row;
    });
  }
  async upload(actor:Actor,body:unknown) {
    const input=dto.uploadCreate.parse(body);const request=await this.request(actor,input.requestId);
    if(request.status!=='Pending')throw new ConflictException('Files can only be added to pending requests.');
    const bytes=Buffer.from(input.contentBase64,'base64');
    if(!bytes.length||bytes.length>5*1024*1024||bytes.toString('base64')!==input.contentBase64)throw new BadRequestException('Invalid file encoding or file exceeds 5 MiB.');
    const valid=input.contentType==='application/pdf'?bytes.subarray(0,5).toString()==='%PDF-':input.contentType==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
    if(!valid)throw new BadRequestException('File signature does not match its type.');
    const filePath=randomUUID();await mkdir(resolve('private-files'),{recursive:true});await writeFile(resolve('private-files',filePath),bytes,{flag:'wx',mode:0o600});
    await this.repo.table(StoredUpload).save({filePath,subject:actor.subject,requestId:input.requestId,fileName:input.fileName,contentType:input.contentType});
    return {requestId:input.requestId,fileName:input.fileName,filePath};
  }
  async attach(actor:Actor,body:unknown) {
    const input=dto.attachmentCreate.parse(body);
    return this.repo.database.transaction(async m=>{
    const row=await m.getRepository(DocumentRequest).findOne({where:{requestId:input.requestId},lock:{mode:'pessimistic_write'}});
    if(!row)throw new NotFoundException('Request not found.');self(actor,row.residentId);
    if(row.status!=='Pending')throw new ConflictException('Files can only be added to pending requests.');
    const file=await m.findOneBy(StoredUpload,{filePath:input.filePath,subject:actor.subject,requestId:input.requestId,fileName:input.fileName});
    if(!file)throw new BadRequestException('Upload a file first using the upload endpoint. Arbitrary storage paths are not accepted.');
    const saved=await m.save(RequestAttachment,{...input,contentType:file.contentType});
    await m.save(AuditEvent,{subject:actor.subject,action:'attachment.created',resource:`RequestAttachment/${saved.attachmentId}`});
    const {contentType,...result}=saved;return result;
    });
  }
  async attachments(actor:Actor,query:unknown) { const {requestId}=z.object({requestId:dto.integer}).parse(query);await this.request(actor,requestId);return this.repo.table(RequestAttachment).find({where:{requestId},select:{attachmentId:true,requestId:true,fileName:true,filePath:true,uploadedAt:true},order:{attachmentId:'ASC'}}); }
  async download(actor:Actor,id:number) { const row=await this.repo.table(RequestAttachment).findOneBy({attachmentId:id});if(!row)throw new NotFoundException();await this.request(actor,row.requestId);return {bytes:await readFile(resolve('private-files',row.filePath)),type:row.contentType}; }
  async notifications(actor:Actor,query:unknown) {
    const input=dto.pagination.extend({requestId:dto.integer.optional()}).parse(query);
    const builder=this.repo.table(Notification).createQueryBuilder('n').innerJoin('n.request','r');
    if(actor.role==='Resident')builder.andWhere('r.residentId=:residentId',{residentId:actor.id});
    if(input.requestId){await this.request(actor,input.requestId);builder.andWhere('n.requestId=:id',{id:input.requestId});}
    return builder.orderBy('n.notificationId','DESC').skip((input.page-1)*input.limit).take(input.limit).getMany();
  }
  async setDelivery(actor:Actor,id:number,body:unknown) {
    const {deliveryStatus}=z.object({deliveryStatus:z.enum(['Pending','Sent','Failed'])}).strict().parse(body);
    const row=await this.repo.table(Notification).findOneBy({notificationId:id});if(!row)throw new NotFoundException();
    row.deliveryStatus=deliveryStatus;row.sentAt=deliveryStatus==='Sent'?(row.sentAt??new Date()):null;
    await this.repo.table(Notification).save(row);await this.repo.audit(actor.subject,'notification.delivery.reported',`Notification/${id}/${deliveryStatus}`);return row;
  }
  async report() { return {requests:await this.repo.table(DocumentRequest).count(),residents:await this.repo.table(Resident).countBy({isActive:true}),byStatus:await this.repo.table(DocumentRequest).createQueryBuilder('r').select('r.status','status').addSelect('COUNT(*)','count').groupBy('r.status').getRawMany()}; }
  async audits(query:unknown) {const {page,limit}=dto.pagination.parse(query);return this.repo.table(AuditEvent).find({order:{auditId:'DESC'},skip:(page-1)*limit,take:limit});}
}
