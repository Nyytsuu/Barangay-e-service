import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter, Inject } from '@nestjs/common';
import { ZodError } from 'zod';
import { BarangayRepository } from './repository.js';
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  constructor(@Inject(BarangayRepository) private readonly repo:BarangayRepository) {}
  async catch(error:any,host:ArgumentsHost) {
    const request=host.switchToHttp().getRequest();
    const response=host.switchToHttp().getResponse();
    const statusCode=error instanceof ZodError?400:error instanceof HttpException?error.getStatus():error?.code==='ER_DUP_ENTRY'?409:500;
    const errors=error instanceof ZodError?error.issues.map(issue=>`${issue.path.join('.')}: ${issue.message}`):
      [statusCode===500?'An unexpected server error occurred.':statusCode===409?'A conflicting record already exists.':String(error.message)];
    if([401,403,429].includes(statusCode)) {
      try { await this.repo.audit(request.actor?.subject??null,`security.denied.${statusCode}`,`${request.method} ${request.path}`); }
      catch { console.error('Security audit could not be stored.'); }
    }
    response.status(statusCode).json({success:false,statusCode,message:'Request could not be completed.',errors,timestamp:new Date().toISOString()});
  }
}
