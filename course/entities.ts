import { Entity, PrimaryGeneratedColumn, PrimaryColumn, Column, ManyToOne, OneToMany, JoinColumn, Index } from 'typeorm';

@Entity('resident')
export class Resident {
  @PrimaryGeneratedColumn({name:'ResidentID'}) residentId: number;
  @Column({name:'FullName',type:'varchar',length:120}) fullName: string;
  @Column({name:'Email',type:'varchar',length:150,unique:true}) email: string;
  @Column({name:'PasswordHash',type:'varchar',length:255,select:false}) passwordHash: string;
  @Column({name:'Address',type:'varchar',length:255}) address: string;
  @Column({type:'boolean',default:true}) isActive: boolean;
  @OneToMany(()=>DocumentRequest,r=>r.resident) requests: DocumentRequest[];
}
@Entity('staff')
export class Staff {
  @PrimaryGeneratedColumn({name:'StaffID'}) staffId: number;
  @Column({name:'FullName',type:'varchar',length:120}) fullName: string;
  @Column({name:'Email',type:'varchar',length:150,unique:true}) email: string;
  @Column({name:'PasswordHash',type:'varchar',length:255,select:false}) passwordHash: string;
  @Column({name:'Role',type:'enum',enum:['Staff','Admin']}) role: 'Staff'|'Admin';
  @Column({type:'boolean',default:true}) isActive: boolean;
  @OneToMany(()=>DocumentRequest,r=>r.staff) requests: DocumentRequest[];
}
@Entity('documenttype')
export class DocumentType {
  @PrimaryGeneratedColumn({name:'DocumentTypeID'}) documentTypeId: number;
  @Column({name:'DocumentName',type:'varchar',length:100,unique:true}) documentName: string;
  @Column({name:'Description',type:'varchar',length:255,nullable:true}) description: string|null;
  @Column({type:'boolean',default:true}) isActive: boolean;
  @OneToMany(()=>DocumentRequest,r=>r.documentType) requests: DocumentRequest[];
}
export const statuses = ['Pending','Approved','Rejected','Ready','Claimed'] as const;
@Entity('documentrequest')
export class DocumentRequest {
  @PrimaryGeneratedColumn({name:'RequestID'}) requestId: number;
  @Index() @Column({name:'ResidentID',type:'int'}) residentId: number;
  @Column({name:'DocumentTypeID',type:'int'}) documentTypeId: number;
  @Column({name:'ProcessedByStaffID',type:'int',nullable:true}) processedByStaffId: number|null;
  @Column({name:'RequestedAt',type:'datetime',default:()=> 'CURRENT_TIMESTAMP'}) requestedAt: Date;
  @Column({name:'Status',type:'enum',enum:statuses,default:'Pending'}) status: typeof statuses[number];
  @ManyToOne(()=>Resident,r=>r.requests,{onDelete:'RESTRICT'}) @JoinColumn({name:'ResidentID'}) resident: Resident;
  @ManyToOne(()=>Staff,s=>s.requests,{nullable:true,onDelete:'RESTRICT'}) @JoinColumn({name:'ProcessedByStaffID'}) staff: Staff|null;
  @ManyToOne(()=>DocumentType,t=>t.requests,{onDelete:'RESTRICT'}) @JoinColumn({name:'DocumentTypeID'}) documentType: DocumentType;
  @OneToMany(()=>RequestAttachment,a=>a.request) attachments: RequestAttachment[];
  @OneToMany(()=>Notification,n=>n.request) notifications: Notification[];
}
@Entity('requestattachment')
export class RequestAttachment {
  @PrimaryGeneratedColumn({name:'AttachmentID'}) attachmentId: number;
  @Index() @Column({name:'RequestID',type:'int'}) requestId: number;
  @Column({name:'FileName',type:'varchar',length:255}) fileName: string;
  @Column({name:'FilePath',type:'varchar',length:500,unique:true}) filePath: string;
  @Column({name:'UploadedAt',type:'datetime',default:()=> 'CURRENT_TIMESTAMP'}) uploadedAt: Date;
  @Column({type:'varchar',length:80}) contentType: string;
  @ManyToOne(()=>DocumentRequest,r=>r.attachments,{onDelete:'RESTRICT'}) @JoinColumn({name:'RequestID'}) request: DocumentRequest;
}
@Entity('notification')
export class Notification {
  @PrimaryGeneratedColumn({name:'NotificationID'}) notificationId: number;
  @Index() @Column({name:'RequestID',type:'int'}) requestId: number;
  @Column({name:'Message',type:'varchar',length:500}) message: string;
  @Column({name:'SentAt',type:'datetime',nullable:true}) sentAt: Date|null;
  @Column({name:'DeliveryStatus',type:'enum',enum:['Pending','Sent','Failed'],default:'Pending'}) deliveryStatus: 'Pending'|'Sent'|'Failed';
  @ManyToOne(()=>DocumentRequest,r=>r.notifications,{onDelete:'RESTRICT'}) @JoinColumn({name:'RequestID'}) request: DocumentRequest;
}
@Entity('session')
export class Session {
  @PrimaryColumn({type:'varchar',length:36}) sessionId: string;
  @Index() @Column({type:'varchar',length:80}) subject: string;
  @Column({type:'datetime'}) expiresAt: Date;
}
@Entity('auditevent')
export class AuditEvent {
  @PrimaryGeneratedColumn() auditId: number;
  @Column({type:'varchar',length:80,nullable:true}) subject: string|null;
  @Column({type:'varchar',length:100}) action: string;
  @Column({type:'varchar',length:255}) resource: string;
  @Column({type:'datetime',default:()=> 'CURRENT_TIMESTAMP'}) recordedAt: Date;
}
@Entity('storedupload')
export class StoredUpload {
  @PrimaryColumn({type:'varchar',length:100}) filePath: string;
  @Column({type:'varchar',length:80}) subject: string;
  @Column({type:'int'}) requestId: number;
  @Column({type:'varchar',length:80}) contentType: string;
  @Column({type:'varchar',length:255}) fileName: string;
  @ManyToOne(()=>DocumentRequest,{onDelete:'RESTRICT'}) @JoinColumn({name:'requestId'}) request: DocumentRequest;
}
@Entity('emaildelivery')
export class EmailDelivery {
  @PrimaryColumn({type:'int'}) notificationId: number;
  @ManyToOne(()=>Notification,{onDelete:'RESTRICT'}) @JoinColumn({name:'notificationId'}) notification: Notification;
  @Column({type:'varchar',length:20}) state: 'Processing'|'Accepted'|'Failed'|'Unknown';
  @Column({type:'datetime',default:()=> 'CURRENT_TIMESTAMP'}) attemptedAt: Date;
  @Column({type:'varchar',length:100,nullable:true}) providerId: string|null;
}
export const entities = [Resident,Staff,DocumentType,DocumentRequest,RequestAttachment,Notification,Session,AuditEvent,StoredUpload,EmailDelivery];
