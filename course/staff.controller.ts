import { Controller, Get, Post, Patch, Put, Delete, Body, Param, Query, Req, Res, HttpCode, Inject } from '@nestjs/common';
import { AuthService, Access, Public } from './auth.js';
import { BarangayService } from './service.js';
import { integer } from './dto.js';

@Controller('api/v1')
export class StaffController {
  constructor(@Inject(AuthService) private readonly auth:AuthService,@Inject(BarangayService) private readonly service:BarangayService) {}
  @Access('Admin') @Get('staff') staff(@Query() q:unknown){return this.service.staff(q);}
  @Access('Admin') @Post('staff') createStaff(@Req() r:any,@Body() b:unknown){return this.service.createStaff(r.actor,b);}
  @Access('Admin') @Patch('staff/:id') editStaff(@Req() r:any,@Param('id') id:string,@Body() b:unknown){return this.service.editStaff(r.actor,integer.parse(id),b);}
  @Access('Admin') @Delete('staff/:id') @HttpCode(204) deleteStaff(@Req() r:any,@Param('id') id:string){return this.service.editStaff(r.actor,integer.parse(id),{},true).then(()=>undefined);}
}
