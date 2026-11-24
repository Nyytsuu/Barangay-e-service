import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

if (existsSync('.env')) {
  console.log('Existing .env preserved. See README.md for administrator setup.');
} else {
  const template = readFileSync('.env.example', 'utf8');
  const configuration = template.replace(/^JWT_SECRET=replace-.*$/m,
    `JWT_SECRET=${randomBytes(48).toString('hex')}`);
  writeFileSync('.env', configuration, { flag: 'wx', mode: 0o600 });
  console.log('Created .env with a random signing secret. No account credentials were generated.');
  console.log('Next: follow README.md to create your administrator, then run npm run dev.');
}
