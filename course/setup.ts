import 'reflect-metadata';
import { hash } from 'bcryptjs';
import { createDataSource } from './database.js';
import { Staff, DocumentType } from './entities.js';
import { password, email } from './dto.js';
const db=await createDataSource().initialize();
try {
  // Schema creation is explicit and only allowed on an empty application database.
  const tables=await db.query('SHOW TABLES');
  if(tables.length===0) await db.synchronize();
  else {
    const delta=await db.driver.createSchemaBuilder().log();
    if(delta.upQueries.length) throw new Error('Schema differs. Apply a reviewed migration; setup never changes existing tables.');
  }
  const repo=db.getRepository(Staff);
  if(!await repo.countBy({role:'Admin',isActive:true})) {
    const secret=password.parse(process.env.COURSE_ADMIN_PASSWORD),address=email.parse(process.env.COURSE_ADMIN_EMAIL);
    await repo.save({fullName:'Barangay Administrator',email:address,passwordHash:await hash(secret,12),role:'Admin'});
  }
  for(const [documentName,description] of [['Barangay Clearance','Barangay clearance certificate'],['Certificate of Residency','Proof of residency'],['Certificate of Indigency','Certificate for assistance applications']]) {
    if(!await db.getRepository(DocumentType).findOneBy({documentName})) await db.getRepository(DocumentType).save({documentName,description});
  }
  console.log('MySQL schema, administrator and three document types are ready.');
} finally { await db.destroy(); }
