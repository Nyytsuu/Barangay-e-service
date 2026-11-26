import { Injectable, Inject, SetMetadata, UnauthorizedException, ForbiddenException, ConflictException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { hash, compare } from 'bcryptjs';
import { MoreThan } from 'typeorm';
import { z } from 'zod';
import { BarangayRepository } from './repository.js';
import { Resident, Staff, Session, AuditEvent } from './entities.js';
import { email, password, residentCreate } from './dto.js';

export interface Actor { id:number; role:'Resident'|'Staff'|'Admin'; subject:string; sessionId:string }
export const Access = (...roles: Actor['role'][]) => SetMetadata('roles',roles);
export const Public = () => SetMetadata('public',true);
export function self(actor:Actor,residentId:number) {
  if (actor.role==='Resident'&&actor.id!==residentId) throw new ForbiddenException('You may only access your own resident records.');
}
export const safeResident = (u:Resident) => ({residentId:u.residentId,fullName:u.fullName,email:u.email,address:u.address});
export const safeStaff = (u:Staff) => ({staffId:u.staffId,fullName:u.fullName,email:u.email,role:u.role});

@Injectable()
export class AuthService {
  constructor(@Inject(BarangayRepository) private readonly repo:BarangayRepository,@Inject(JwtService) readonly jwt:JwtService) {}
  async register(body:unknown) {
    const input=residentCreate.parse(body);
    const passwordHash=await hash(input.password,12);
    const row=await this.repo.table(Resident).save({fullName:input.fullName,email:input.email,address:input.address,passwordHash});
    await this.repo.audit(`Resident:${row.residentId}`,'resident.registered',`Resident/${row.residentId}`);
    return safeResident(row);
  }
  async login(body:unknown) {
    const input=z.object({email,password:z.string().min(1).max(128),role:z.enum(['Resident','Staff','Admin']).default('Resident')}).strict().parse(body);
    const resident=input.role==='Resident';
    const query=this.repo.table(resident?Resident:Staff).createQueryBuilder('u').addSelect('u.passwordHash').where('u.email = :email AND u.isActive = true',{email:input.email});
    const row:Resident|Staff|null=await query.getOne() as Resident|Staff|null;
    // Fixed bcrypt hash makes unknown-account work comparable without storing a plaintext dummy credential.
    const valid=await compare(input.password,row?.passwordHash || '$2b$12$C6UzMDM.H6dfI/f/IKcEe.6rdW.tWbslC9FfRCVKG8CZK6x2Yk.RG');
    if(!row||!valid||(!resident&&(row as Staff).role!==input.role)) throw new UnauthorizedException('Invalid login credentials.');
    const id=resident?(row as Resident).residentId:(row as Staff).staffId;
    const subject=`${resident?'Resident':'Staff'}:${id}`;
    const sessionId=randomUUID();
    await this.repo.database.transaction(async manager=>{
      // Account lock serializes session issuance with password changes and deactivation.
      const current=await manager.getRepository(resident?Resident:Staff).createQueryBuilder('u').addSelect('u.passwordHash').setLock('pessimistic_write').where(`u.${resident?'residentId':'staffId'}=:id`,{id}).getOne();
      if(!current||!current.isActive||current.passwordHash!==row.passwordHash)throw new UnauthorizedException('Invalid login credentials.');
      await manager.save(Session,{sessionId,subject,expiresAt:new Date(Date.now()+3600_000)});
      await manager.save(AuditEvent,{subject,action:'auth.login',resource:'Session'});
    });
    return {accessToken:await this.jwt.signAsync({sub:subject,jti:sessionId,role:input.role}),tokenType:'Bearer',expiresIn:3600,user:resident?safeResident(row as Resident):safeStaff(row as Staff)};
  }
  async logout(actor:Actor) { await this.repo.table(Session).delete({sessionId:actor.sessionId}); await this.repo.audit(actor.subject,'auth.logout','Session'); }
  async me(actor:Actor) { return actor.role==='Resident'?safeResident((await this.repo.table(Resident).findOneByOrFail({residentId:actor.id}))):safeStaff(await this.repo.table(Staff).findOneByOrFail({staffId:actor.id})); }
  async changePassword(actor:Actor,body:unknown) {
    const input=z.object({currentPassword:z.string().min(1).max(128),newPassword:password}).strict().parse(body);
    const entity=actor.role==='Resident'?Resident:Staff;
    const field=actor.role==='Resident'?'residentId':'staffId';
    const row=await this.repo.table(entity).createQueryBuilder('u').addSelect('u.passwordHash').where(`u.${field} = :id`,{id:actor.id}).getOneOrFail();
    if(!await compare(input.currentPassword,row.passwordHash)) throw new UnauthorizedException('Current password is incorrect.');
    const passwordHash=await hash(input.newPassword,12);
    await this.repo.database.transaction(async manager=>{
      const result=await manager.getRepository(entity).createQueryBuilder().update().set({passwordHash}).where(`${field} = :id AND PasswordHash = :old`,{id:actor.id,old:row.passwordHash}).execute();
      if(!result.affected) throw new ConflictException('Account changed; sign in again.');
      await manager.delete(Session,{subject:actor.subject});
    });
    await this.repo.audit(actor.subject,'auth.password.changed',actor.subject);
    return {message:'Password changed. Sign in again.'};
  }
}
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector:Reflector,@Inject(AuthService) private readonly auth:AuthService,@Inject(BarangayRepository) private readonly repo:BarangayRepository) {}
  async canActivate(context:ExecutionContext) {
    if(this.reflector.getAllAndOverride('public',[context.getHandler(),context.getClass()])) return true;
    const request=context.switchToHttp().getRequest();
    const header=String(request.headers.authorization || '');
    if(!header.startsWith('Bearer ')) throw new UnauthorizedException('A bearer token is required.');
    let payload:any;
    try { payload=await this.auth.jwt.verifyAsync(header.slice(7)); } catch { throw new UnauthorizedException('Token is invalid or expired.'); }
    if(typeof payload.sub!=='string'||typeof payload.jti!=='string'||!/^(Resident|Staff):[1-9][0-9]*$/.test(payload.sub)) throw new UnauthorizedException('Invalid token claims.');
    const session=await this.repo.table(Session).findOneBy({sessionId:payload.jti,subject:payload.sub,expiresAt:MoreThan(new Date())});
    if(!session) throw new UnauthorizedException('Session expired or revoked.');
    const [kind,rawId]=payload.sub.split(':'); const id=Number(rawId);
    const row=kind==='Resident'?await this.repo.table(Resident).findOneBy({residentId:id,isActive:true}):await this.repo.table(Staff).findOneBy({staffId:id,isActive:true});
    if(!row) throw new UnauthorizedException('Account disabled or missing.');
    const role=kind==='Resident'?'Resident':(row as Staff).role;
    request.actor={id,role,subject:payload.sub,sessionId:payload.jti} satisfies Actor;
    const roles=this.reflector.getAllAndOverride<Actor['role'][]>('roles',[context.getHandler(),context.getClass()]);
    if(roles?.length&&!roles.includes(role)) throw new ForbiddenException('Your role cannot perform this action.');
    return true;
  }
}
