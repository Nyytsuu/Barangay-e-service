import { Controller, Get, Post, Patch, Put, Delete, Body, Param, Query, Req, Res, HttpCode, Inject } from '@nestjs/common';
import { AuthService, Access, Public } from './auth.js';
import { BarangayService } from './service.js';
import { integer } from './dto.js';

@Controller('api/v1')
export class DocumentTypesController {
  constructor(@Inject(AuthService) private readonly auth:AuthService,@Inject(BarangayService) private readonly service:BarangayService) {}
  @Public() @Get('document-types') types(@Query() q:unknown){return this.service.types(q);}
  @Public() @Get('document-types/:id') type(@Param('id') id:string){return this.service.type(integer.parse(id));}
  @Access('Admin') @Post('document-types') createType(@Req() r:any,@Body() b:unknown){return this.service.saveType(r.actor,b);}
  @Access('Admin') @Patch('document-types/:id') editType(@Req() r:any,@Param('id') id:string,@Body() b:unknown){return this.service.saveType(r.actor,b,integer.parse(id));}
  @Access('Admin') @Delete('document-types/:id') @HttpCode(204) deleteType(@Req() r:any,@Param('id') id:string){return this.service.deleteType(r.actor,integer.parse(id));}
}
