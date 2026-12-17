import bcrypt from 'bcryptjs';
import { db } from '../src/config/db.js';
import { password } from '../src/modules/auth/auth.schema.js';

async function seed() {
  if (process.env.NODE_ENV === 'production') throw new Error('Development fixtures only');
  const demoPassword = password.parse(process.env.DEMO_PASSWORD);
  const [adaHash, benHash, camHash] = await Promise.all([
    bcrypt.hash(demoPassword, 12),
    bcrypt.hash(demoPassword, 12),
    bcrypt.hash(demoPassword, 12),
  ]);

  await db.transaction(async (tx) => {
    if (await tx.orm.User.select('id').first()) {
      console.log('Skipped fixtures because this database already contains users.');
      return;
    }

    const ada = await tx.orm.User.create({ email: 'ada@example.com', passwordHash: adaHash });
    const ben = await tx.orm.User.create({ email: 'ben@example.com', passwordHash: benHash });
    const cam = await tx.orm.User.create({ email: 'cam@example.com', passwordHash: camHash });

    const product = await tx.orm.Team.create({ name: 'Product' });
    const support = await tx.orm.Team.create({ name: 'Support' });
    for (const [teamId, userId] of [
      [product.id, ada.id],
      [support.id, cam.id],
    ] as const) {
      await tx.orm.TeamMember.create({ teamId, userId, role: 'OWNER' });
      await tx.orm.TeamMember.create({ teamId, userId: ben.id });
    }

    await tx.orm.Note.create({
      teamId: product.id,
      authorId: ada.id,
      title: 'Launch meeting',
      content: 'Review the onboarding checklist on Monday.',
    });
    await tx.orm.Note.create({
      teamId: product.id,
      authorId: ben.id,
      title: 'Interview guide',
      content: 'Ask how people recover a draft.',
    });
    await tx.orm.Note.create({
      teamId: support.id,
      authorId: cam.id,
      title: 'Shift handoff',
      content: 'Check the queue before opening new tickets.',
    });
    console.log('Created three development users, two teams and three notes.');
  });
}

seed()
  .catch(() => {
    console.error('Seed failed. Check migrations, NODE_ENV and DEMO_PASSWORD.');
    process.exitCode = 1;
  })
  .finally(() => db.close());
