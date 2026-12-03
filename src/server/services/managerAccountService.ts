import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { SignJWT } from 'jose';
import { prisma } from '@/lib/db/prisma';
import { usernameSchema, adminManagerSetupSchema } from '@/lib/validation';
import { recordAuditLog } from './auditService';

/** Validated account creation shared by the Admin action and controlled setup tooling. */
export async function createManagerAccountWithSetupInvite(actorId: string, input: unknown) {
  const admin = await prisma.user.findUnique({ where: { id: actorId }, select: { id: true, role: true, isActive: true } });
  if (!admin?.isActive || admin.role !== 'ADMIN') throw new Error('Hanya Admin aktif yang dapat membuat akun Manager.');
  const parsed = adminManagerSetupSchema.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || 'Input akun Manager tidak valid.');
  const data = parsed.data;
  if (!data.isActive) throw new Error('Akun Manager baru harus aktif agar dapat menyelesaikan setup.');

  const name = data.name.trim();
  const username = data.username.trim().toLowerCase();
  const validUsername = usernameSchema.safeParse(username);
  if (!validUsername.success) throw new Error(validUsername.error.issues[0]?.message || 'Username tidak valid.');
  const email = data.email?.trim().toLowerCase() || null;
  const employeeId = data.employeeId.trim().toUpperCase();
  const duplicateByName = await prisma.user.findFirst({
    where: { name: { equals: name, mode: 'insensitive' } },
    select: { name: true, username: true, role: true, isActive: true },
  });
  const duplicateByEmail = email ? await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
    select: { name: true, username: true, role: true, isActive: true },
  }) : null;
  const duplicate = duplicateByName || duplicateByEmail;
  if (duplicate) throw new Error(`Akun dengan nama/email tersebut sudah ada (${duplicate.name}, @${duplicate.username}).`);
  const usernameTaken = await prisma.user.findFirst({ where: { username }, select: { id: true } });
  if (usernameTaken) throw new Error(`Username @${username} sudah digunakan.`);

  const authSecret = process.env.AUTH_SECRET;
  if (!authSecret) throw new Error('AUTH_SECRET belum dikonfigurasi.');
  const passwordHash = await bcrypt.hash(randomBytes(48).toString('base64url'), 12);
  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        name,
        username,
        email,
        employeeId,
        role: 'MANAGER',
        position: data.position.trim() || 'Manager',
        departmentId: data.departmentId || null,
        team: data.team?.trim().toUpperCase() || null,
        phone: data.phone?.trim() || null,
        isActive: true,
        mustChangePassword: true,
        passwordHash,
      },
      select: { id: true, name: true, username: true, email: true, employeeId: true, role: true },
    });
    const audit = await recordAuditLog({
      userId: admin.id,
      action: 'ADMIN_CREATE_MANAGER_SETUP',
      entity: 'User',
      entityId: created.id,
      metadata: { username: created.username, role: created.role, email: created.email, employeeId: created.employeeId },
    }, tx);
    if (!audit) throw new Error('Gagal mencatat audit pembuatan akun.');
    return created;
  });
  const token = await new SignJWT({ purpose: 'manager-password-setup' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setJti(randomBytes(32).toString('base64url'))
    .setIssuedAt()
    .setExpirationTime('72h')
    .sign(new TextEncoder().encode(authSecret));
  return { user, setupToken: token, expiresInHours: 72 };
}
