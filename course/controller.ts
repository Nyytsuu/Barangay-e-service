import { Controller, Get, Post, Patch, Put, Delete, Body, Param, Query, Req, Res, HttpCode, Inject } from '@nestjs/common';
import { AuthService, Access, Public } from './auth.js';
import { BarangayService } from './service.js';
import { integer } from './dto.js';

@Controller('api/v1')
export class BarangayController {
  constructor(@Inject(AuthService) private readonly auth:AuthService,@Inject(BarangayService) private readonly service:BarangayService) {}
  @Get('document-requests') requests(@Req() r:any,@Query() q:unknown){return this.service.requests(r.actor,q);}
  @Get('document-requests/:id') request(@Req() r:any,@Param('id') id:string){return this.service.request(r.actor,integer.parse(id));}
  @Access('Resident') @Post('document-requests') createRequest(@Req() r:any,@Body() b:unknown){return this.service.createRequest(r.actor,b);}
  @Access('Staff','Admin') @Put('document-requests/:id') replaceRequest(@Req() r:any,@Param('id') id:string,@Body() b:unknown){return this.service.updateRequest(r.actor,integer.parse(id),b,true);}
  @Access('Staff','Admin') @Patch('document-requests/:id') status(@Req() r:any,@Param('id') id:string,@Body() b:unknown){return this.service.updateRequest(r.actor,integer.parse(id),b);}
  @Post('request-attachments/upload') upload(@Req() r:any,@Body() b:unknown){return this.service.upload(r.actor,b);}
  @Post('request-attachments') attach(@Req() r:any,@Body() b:unknown){return this.service.attach(r.actor,b);}
  @Get('request-attachments') attachments(@Req() r:any,@Query() q:unknown){return this.service.attachments(r.actor,q);}
  @Get('request-attachments/:id/download') async download(@Req() r:any,@Param('id') id:string,@Res() response:any){const file=await this.service.download(r.actor,integer.parse(id));response.type(file.type).header('Content-Disposition','attachment').send(file.bytes);}
  @Get('notifications') notifications(@Req() r:any,@Query() q:unknown){return this.service.notifications(r.actor,q);}
  @Access('Staff','Admin') @Patch('notifications/:id') delivery(@Req() r:any,@Param('id') id:string,@Body() b:unknown){return this.service.setDelivery(r.actor,integer.parse(id),b);}
  @Access('Staff','Admin') @Get('reports/summary') report(){return this.service.report();}
  @Access('Admin') @Get('audit-logs') audits(@Query() q:unknown){return this.service.audits(q);}
}
