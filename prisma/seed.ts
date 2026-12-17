import bcrypt from 'bcryptjs';
import { db } from '../src/config/db';
import { password } from '../src/modules/auth/auth.schema';

async function seed() {
  if (process.env.NODE_ENV === 'production') throw new Error('Development fixtures only');
  const demoPassword = password.parse(process.env.DEMO_PASSWORD);
  const [adaHash, benHash, camHash] = await Promise.all([
    bcrypt.hash(demoPassword, 12),
    bcrypt.hash(demoPassword, 12),
    bcrypt.hash(demoPassword, 12),
  ]);

  await db.$transaction(async (tx) => {
    if (await tx.user.count()) {
      console.log('Skipped fixtures because this database already contains users.');
      return;
    }

    const ada = await tx.user.create({ data: { email: 'ada@example.com', passwordHash: adaHash } });
    const ben = await tx.user.create({ data: { email: 'ben@example.com', passwordHash: benHash } });
    const cam = await tx.user.create({ data: { email: 'cam@example.com', passwordHash: camHash } });

    await tx.team.create({
      data: {
        name: 'Product',
        members: { create: [{ userId: ada.id, role: 'OWNER' }, { userId: ben.id }] },
        notes: {
          create: [
            {
              authorId: ada.id,
              title: 'Launch meeting',
              content: 'Review the onboarding checklist on Monday.',
            },
            {
              authorId: ben.id,
              title: 'Interview guide',
              content: 'Ask how people recover a draft.',
            },
          ],
        },
      },
    });
    await tx.team.create({
      data: {
        name: 'Support',
        members: { create: [{ userId: cam.id, role: 'OWNER' }, { userId: ben.id }] },
        notes: {
          create: {
            authorId: cam.id,
            title: 'Shift handoff',
            content: 'Check the queue before opening new tickets.',
          },
        },
      },
    });
    console.log('Created three development users, two teams and three notes.');
  });
}

seed()
  .catch(() => {
    console.error('Seed failed. Check migrations, NODE_ENV and DEMO_PASSWORD.');
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
