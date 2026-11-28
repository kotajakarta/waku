import dotenv from 'dotenv';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { PrismaClient, UserRole } from '@prisma/client';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const defaultDeviceId = process.env.DEVICE_ID?.trim() || 'default';
  const adminUsername = process.env.DEFAULT_ADMIN_USERNAME?.trim() || 'admin';
  const adminEmail = process.env.DEFAULT_ADMIN_EMAIL?.trim() || 'admin@wa-gowa.local';
  const adminPassword = process.env.DEFAULT_ADMIN_PASSWORD?.trim() || 'Admin123!';

  const device = await prisma.device.upsert({
    where: { gowaDeviceId: defaultDeviceId },
    update: {},
    create: {
      gowaDeviceId: defaultDeviceId,
      label: defaultDeviceId,
    },
  });

  const passwordHash = await bcrypt.hash(adminPassword, 10);
  const admin = await prisma.user.upsert({
    where: { username: adminUsername },
    update: {},
    create: {
      username: adminUsername,
      email: adminEmail,
      name: 'Administrator',
      passwordHash,
      role: UserRole.ADMIN,
      isActive: true,
    },
  });

  await prisma.userDeviceAccess.upsert({
    where: {
      userId_deviceId: {
        userId: admin.id,
        deviceId: device.id,
      },
    },
    update: { canSend: true },
    create: {
      userId: admin.id,
      deviceId: device.id,
      canSend: true,
    },
  });

  console.log(`Seed complete: admin="${admin.username}", device="${device.gowaDeviceId}"`);
}

main()
  .catch((err: unknown) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
