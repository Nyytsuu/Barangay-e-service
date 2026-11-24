import {Inject,Injectable,type OnApplicationBootstrap,type OnApplicationShutdown} from '@nestjs/common';
import {BarangayRepository} from './repository.js';
import {Notification,EmailDelivery,DocumentRequest,Resident} from './entities.js';

@Injectable()
export class EmailWorker implements OnApplicationBootstrap,OnApplicationShutdown {
  private timer?:ReturnType<typeof setInterval>;private busy=false;
  constructor(@Inject(BarangayRepository)private readonly repo:BarangayRepository){}
  onApplicationBootstrap() {
    if(process.env.COURSE_EMAIL_ENABLED!=='true')return;
    if(!process.env.RESEND_API_KEY||!process.env.EMAIL_FROM)throw new Error('Email requires RESEND_API_KEY and EMAIL_FROM.');
    this.timer=setInterval(()=>{void this.dispatch().catch(()=>console.error('Email worker unavailable.'));},30_000);this.timer.unref();
  }
  onApplicationShutdown(){if(this.timer)clearInterval(this.timer);}
  async dispatch(fetcher:typeof fetch=fetch) {
    if(this.busy||process.env.COURSE_EMAIL_ENABLED!=='true')return;
    this.busy=true;
    try {
      const rows=await this.repo.table(Notification).createQueryBuilder('n').leftJoin(EmailDelivery,'d','d.notificationId=n.notificationId').where("n.deliveryStatus='Pending' AND d.notificationId IS NULL").orderBy('n.notificationId').take(20).getMany();
      for(const row of rows) {
        // The unique delivery record is a durable claim. Uncertain sends are never retried automatically.
        try {await this.repo.table(EmailDelivery).insert({notificationId:row.notificationId,state:'Processing',providerId:null});}catch(e:any){if(e.code==='ER_DUP_ENTRY')continue;throw e;}
        const request=await this.repo.table(DocumentRequest).findOneByOrFail({requestId:row.requestId});
        const resident=await this.repo.table(Resident).findOneBy({residentId:request.residentId,isActive:true});
        let state:EmailDelivery['state']='Failed',providerId:string|null=null;
        if(resident) {
          try {
            const response=await fetcher('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10_000),headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json','Idempotency-Key':`barangay-${row.notificationId}`},body:JSON.stringify({from:process.env.EMAIL_FROM,to:[resident.email],subject:'Barangay request update',text:`There is an update to your barangay document request. Sign in to your account to view it.`})});
            if(response.ok){const result:any=await response.json();if(typeof result.id==='string'&&result.id.length<=100){state='Accepted';providerId=result.id;}else state='Unknown';}
            else {state=response.status>=400&&response.status<500&&response.status!==408?'Failed':'Unknown';await response.body?.cancel();}
          }catch{state='Unknown';}
        }
        await this.repo.database.transaction(async m=>{
          await m.update(EmailDelivery,row.notificationId,{state,providerId});
          // Sent means submitted successfully to the email provider, not proof of inbox delivery.
          await m.update(Notification,row.notificationId,{deliveryStatus:state==='Accepted'?'Sent':'Failed',sentAt:state==='Accepted'?new Date():null});
        });
      }
    }finally{this.busy=false;}
  }
}
