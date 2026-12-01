import bcrypt from 'bcryptjs';
import { prisma } from '../src/lib/db/prisma';

const PASSWORD = 'Operator123!';
const POLICY_KEY = 'operatorInitialPasswordPolicyVersion';
const POLICY_VERSION = '2026-11-26-v1';

async function main() {
  const database = await prisma.$queryRaw<{ database: string; schema: string }[]>`
    SELECT current_database() AS database, current_schema() AS schema
  `;
  const before = await prisma.user.groupBy({ by: ['role'], _count: { _all: true } });
  const priorPolicy = await prisma.systemSetting.findUnique({ where: { key: POLICY_KEY }, select: { value: true } });
  if (priorPolicy?.value !== POLICY_VERSION) {
    const passwordHash = await bcrypt.hash(PASSWORD, 12);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('operator-initial-password-policy'))`;
      const policy = await tx.systemSetting.findUnique({ where: { key: POLICY_KEY }, select: { value: true } });
      if (policy?.value !== POLICY_VERSION) {
        await tx.user.updateMany({
          where: { role: 'OPERATOR' },
          data: { passwordHash, mustChangePassword: true },
        });
        await tx.systemSetting.upsert({
          where: { key: POLICY_KEY },
          create: { key: POLICY_KEY, value: POLICY_VERSION },
          update: { value: POLICY_VERSION },
        });
      }
    });
  }

  const operators = await prisma.user.findMany({
    where: { role: 'OPERATOR' },
    select: { passwordHash: true, mustChangePassword: true },
  });
  const pendingOperators = operators.filter((user) => user.mustChangePassword);
  const matches = await Promise.all(pendingOperators.map(({ passwordHash }) => bcrypt.compare(PASSWORD, passwordHash)));
  const remainingInitialPassword = pendingOperators.length;
  const otherRoles = before.filter(({ role }) => role !== 'OPERATOR').map(({ role, _count }) => `${role}:${_count._all}`).join(', ') || 'none';

  console.log(JSON.stringify({
    database: database[0]?.database,
    schema: database[0]?.schema,
    operatorCount: operators.length,
    pendingInitialPasswordMatches: matches.filter(Boolean).length,
    mustChangePasswordCount: remainingInitialPassword,
    otherRoleCountsUnchanged: otherRoles,
    appliedNow: priorPolicy?.value !== POLICY_VERSION,
  }, null, 2));

  if (matches.some((match) => !match) || (priorPolicy?.value !== POLICY_VERSION && remainingInitialPassword !== operators.length)) {
    throw new Error('Verifikasi akun Operator gagal.');
  }
}

main().finally(async () => prisma.$disconnect());
