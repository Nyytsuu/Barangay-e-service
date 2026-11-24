import { Controller, Get, Post, Patch, Put, Delete, Body, Param, Query, Req, Res, HttpCode, Inject } from '@nestjs/common';
import { AuthService, Access, Public } from './auth.js';
import { BarangayService } from './service.js';
import { integer } from './dto.js';

@Controller('api/v1')
export class ResidentsController {
  constructor(@Inject(AuthService) private readonly auth:AuthService,@Inject(BarangayService) private readonly service:BarangayService) {}
  @Public() @Post('residents') register(@Body() b:unknown){return this.auth.register(b);}
  @Access('Staff','Admin') @Get('residents') residents(@Query() q:unknown){return this.service.residents(q);}
  @Get('residents/:id') resident(@Req() r:any,@Param('id') id:string){return this.service.resident(r.actor,integer.parse(id));}
  @Access('Resident','Admin') @Patch('residents/:id') editResident(@Req() r:any,@Param('id') id:string,@Body() b:unknown){return this.service.editResident(r.actor,integer.parse(id),b);}
  @Access('Admin') @Delete('residents/:id') @HttpCode(204) deleteResident(@Req() r:any,@Param('id') id:string){return this.service.deleteResident(r.actor,integer.parse(id));}
}
