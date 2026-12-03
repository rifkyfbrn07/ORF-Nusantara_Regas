'use server';

import bcrypt from 'bcryptjs';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/server/services/auditService';

const setupSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter.').max(128),
  confirmation: z.string().min(1),
}).refine((data) => data.password === data.confirmation, {
  message: 'Konfirmasi kata sandi tidak sama.',
  path: ['confirmation'],
});

export async function completeManagerPasswordSetupAction(input: {
  token: string;
  password: string;
  confirmation: string;
}) {
  const parsed = setupSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message || 'Input tidak valid.' };

  try {
    const authSecret = process.env.AUTH_SECRET;
    if (!authSecret) throw new Error('Setup tidak tersedia.');
    const { payload } = await jwtVerify(parsed.data.token, new TextEncoder().encode(authSecret), { algorithms: ['HS256'] });
    if (payload.purpose !== 'manager-password-setup' || typeof payload.sub !== 'string' || !payload.jti) {
      throw new Error('Tautan setup tidak valid atau sudah digunakan.');
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    const username = await prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, name: true, username: true, role: true, isActive: true, mustChangePassword: true },
      });
      if (!target || !target.isActive || target.role !== 'MANAGER' || !target.mustChangePassword) {
        throw new Error('Tautan setup tidak valid atau sudah digunakan.');
      }
      const changed = await tx.user.updateMany({
        where: { id: target.id, role: 'MANAGER', isActive: true, mustChangePassword: true },
        data: { passwordHash, mustChangePassword: false },
      });
      if (changed.count !== 1) throw new Error('Tautan setup tidak valid atau sudah digunakan.');
      const audit = await recordAuditLog({
        userId: target.id,
        action: 'COMPLETE_MANAGER_PASSWORD_SETUP',
        entity: 'User',
        entityId: target.id,
        metadata: { username: target.username },
      }, tx);
      if (!audit) throw new Error('Gagal mencatat penyelesaian setup akun.');
      return target.username;
    });

    return { success: true, username };
  } catch {
    return { success: false, error: 'Tautan setup tidak valid, kedaluwarsa, atau sudah digunakan.' };
  }
}
