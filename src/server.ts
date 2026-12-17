import { db } from './config/db';
import { env } from './config/env';
import { createApp } from './app';

const server = createApp().listen(env.PORT, '127.0.0.1', () => {
  console.log('Notes API listening on port', env.PORT);
});

function shutdown() {
  const deadline = setTimeout(() => process.exit(1), 10000);
  deadline.unref();
  server.close((error) => {
    if (error) process.exitCode = 1;
    void db.$disconnect().catch(() => {
      process.exitCode = 1;
    });
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
