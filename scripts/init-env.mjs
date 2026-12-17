import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const config = readFileSync('.env.example', 'utf8')
  .replace(/^JWT_SECRET=$/m, 'JWT_SECRET=' + randomBytes(32).toString('hex'))
  .replace(/^DEMO_PASSWORD=$/m, 'DEMO_PASSWORD=' + randomBytes(18).toString('base64url'));

writeFileSync('.env', config, { flag: 'wx', mode: 0o600 });
