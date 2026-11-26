import {readdirSync,readFileSync,writeFileSync} from 'node:fs';
const operations=[];
for(const file of readdirSync('course').filter(f=>f.endsWith('.controller.ts')||f==='controller.ts')){
  for(const line of readFileSync('course/'+file,'utf8').split('\n')){
    const m=line.match(/@(Get|Post|Put|Patch|Delete)\('([^']+)'\)/);if(!m)continue;
    const access=line.match(/@Access\(([^)]+)\)/);
    operations.push({method:m[1].toUpperCase(),path:'/api/v1/'+m[2],access:line.includes('@Public()')?'Public':access?access[1].replaceAll("'",''):'Authenticated; ownership enforced',controller:file});
  }
}
const collection=JSON.parse(readFileSync('docs/postman/Course.postman_collection.json','utf8'));
for(const op of operations){const pattern=new RegExp('^'+op.path.replace('/api/v1','').replaceAll(':id','[^/]+')+'$');op.tested=collection.item.some(item=>item.request.method===op.method&&pattern.test(item.request.url.replace('{{baseUrl}}','').split('?')[0]));}
if(operations.some(o=>!o.tested))throw Error('An API operation lacks a collection test.');
writeFileSync('docs/course-api.json',JSON.stringify(operations,null,2)+'\n');
console.log(`${operations.length} unique operations; all covered by the course collection.`);
