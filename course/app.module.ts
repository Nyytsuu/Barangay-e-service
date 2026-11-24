import { Module, Global } from '@nestjs/common';
import { APP_GUARD, APP_FILTER } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { databaseOptions } from './database.js';
import { BarangayRepository } from './repository.js';
import { AuthService, AuthGuard } from './auth.js';
import { BarangayService } from './service.js';
import { AuthModule, ResidentsModule, StaffModule, DocumentTypesModule, RequestsModule } from './domain.modules.js';
import { ApiExceptionFilter } from './errors.js';
import { EmailWorker } from './email.js';

export function createAppModule() {
  const secret=process.env.COURSE_JWT_SECRET;
  if(!secret||secret.length<48)throw new Error('Set COURSE_JWT_SECRET to at least 48 random characters.');
  @Global()
  @Module({imports:[TypeOrmModule.forRoot({...databaseOptions(),retryAttempts:0}),JwtModule.register({secret,signOptions:{algorithm:'HS256',issuer:'barangay-course',audience:'barangay-client',expiresIn:3600},verifyOptions:{algorithms:['HS256'],issuer:'barangay-course',audience:'barangay-client'}})],
    providers:[BarangayRepository,AuthService,BarangayService,EmailWorker],exports:[BarangayRepository,AuthService,BarangayService,EmailWorker]})
  class ServicesModule {}
  @Module({imports:[ServicesModule,AuthModule,ResidentsModule,StaffModule,DocumentTypesModule,RequestsModule],providers:[{provide:APP_GUARD,useClass:AuthGuard},{provide:APP_FILTER,useClass:ApiExceptionFilter}]})
  class AppModule {}
  return AppModule;
}
