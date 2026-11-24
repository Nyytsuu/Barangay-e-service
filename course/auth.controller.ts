import { Controller, Get, Post, Patch, Put, Delete, Body, Param, Query, Req, Res, HttpCode, Inject } from '@nestjs/common';
import { AuthService, Access, Public } from './auth.js';
import { BarangayService } from './service.js';
import { integer } from './dto.js';

@Controller('api/v1')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth:AuthService,@Inject(BarangayService) private readonly service:BarangayService) {}
  @Public() @Post('auth/login') @HttpCode(200) login(@Body() b:unknown){return this.auth.login(b);}
  @Post('auth/logout') @HttpCode(204) logout(@Req() r:any){return this.auth.logout(r.actor);}
  @Get('auth/me') me(@Req() r:any){return this.auth.me(r.actor);}
  @Post('auth/change-password') @HttpCode(200) password(@Req() r:any,@Body() b:unknown){return this.auth.changePassword(r.actor,b);}
}
