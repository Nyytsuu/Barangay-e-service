import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
@Module({controllers:[AuthController]})
export class AuthModule {}
import { ResidentsController } from './residents.controller.js';
@Module({controllers:[ResidentsController]})
export class ResidentsModule {}
import { StaffController } from './staff.controller.js';
@Module({controllers:[StaffController]})
export class StaffModule {}
import { DocumentTypesController } from './documenttypes.controller.js';
@Module({controllers:[DocumentTypesController]})
export class DocumentTypesModule {}
import { BarangayController } from './controller.js';
@Module({controllers:[BarangayController]})
export class RequestsModule {}
