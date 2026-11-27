// Local-only portable MySQL bootstrap. Never overwrites an existing configuration.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { parseEnv } from 'node:util';
import mysql from 'mysql2/promise';
if (!existsSync('.env.course')) {
  const root = randomBytes(32).toString('hex'), app = randomBytes(32).toString('hex');
  mkdirSync('.runtime',{recursive:true});
  writeFileSync('.runtime/mysql-init.sql', `ALTER USER 'root'@'localhost' IDENTIFIED BY '${root}';\nCREATE DATABASE IF NOT EXISTS barangay_course CHARACTER SET utf8mb4;\nCREATE DATABASE IF NOT EXISTS barangay_course_test CHARACTER SET utf8mb4;\nCREATE USER IF NOT EXISTS 'barangay'@'127.0.0.1' IDENTIFIED BY '${app}';\nGRANT ALL ON barangay_course.* TO 'barangay'@'127.0.0.1';\nGRANT ALL ON barangay_course_test.* TO 'barangay'@'127.0.0.1';\n`);
  writeFileSync('.runtime/mysql-admin.cnf',`[client]\nhost=127.0.0.1\nport=3307\nuser=root\npassword=${root}\n`);
  writeFileSync('.env.course',`MYSQL_HOST=127.0.0.1\nMYSQL_PORT=3307\nMYSQL_USER=barangay\nMYSQL_PASSWORD=${app}\nMYSQL_DATABASE=barangay_course\nCOURSE_JWT_SECRET=${randomBytes(48).toString('hex')}\nCOURSE_ADMIN_EMAIL=admin@example.test\nCOURSE_ADMIN_PASSWORD=${randomBytes(18).toString('base64url')}\nCOURSE_PORT=3443\n`);
  console.log('Created private .env.course credentials. They are excluded from Git.');
}
const base=resolve('.runtime/mysql/mysql-8.4.13.1-winx64'), data=resolve('.runtime/mysql-data');
if(!existsSync(base)) throw new Error('Install MySQL 8.4 first; see docs/course-setup.md.');
async function databaseAlreadyRunning() {
  const config=parseEnv(readFileSync('.env.course','utf8'));
  let connection;
  try {
    connection=await mysql.createConnection({host:'127.0.0.1',port:3307,user:config.MYSQL_USER||'barangay',password:config.MYSQL_PASSWORD,connectTimeout:3000});
  } catch(error) {
    if(error.code==='ECONNREFUSED') return false;
    throw new Error('Could not verify MySQL on port 3307. Check the existing server and .env.course credentials. No second server was started.');
  }
  try {
    const [rows]=await connection.query('SELECT @@datadir AS dataDirectory');
    if(resolve(rows[0].dataDirectory).toLowerCase()!==data.toLowerCase()) {
      throw new Error('Port 3307 belongs to a different MySQL data directory. No second server was started.');
    }
    return true;
  } finally {
    await connection.end();
  }
}
if(await databaseAlreadyRunning()) {
  console.log('MySQL is already running on 127.0.0.1:3307 using this project\'s database. No restart is needed.');
  console.log('Continue with the backend and Postman.');
} else {
  const args=[`--basedir=${base}`,`--datadir=${data}`,'--port=3307','--bind-address=127.0.0.1','--mysqlx=OFF','--console'];
  if(existsSync('.runtime/mysql-init.sql')) args.push(`--init-file=${resolve('.runtime/mysql-init.sql')}`);
  const child=spawn(resolve(base,'bin/mysqld.exe'),args,{stdio:'inherit',windowsHide:true});
  child.on('error',()=>{console.error('Could not start local MySQL. Check the portable installation in .runtime/mysql.');process.exitCode=1;});
  child.on('exit',code=>{process.exitCode=code||0;});
}
