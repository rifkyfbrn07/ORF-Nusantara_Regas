'use server';

import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/db/prisma';
import { requireAdmin } from '@/lib/auth/session';
import {
  adminPasswordResetSchema,
  adminUserCreateSchema,
  adminUserUpdateSchema,
  usernameSchema,
  type AdminUserCreateInput,
  type AdminUserUpdateInput,
} from '@/lib/validation';
import { recordAuditLog } from '@/server/services/auditService';
import { assertNoPendingLeaveRequestsForRoutingChange } from '@/server/services/leaveService';
import { getUserDeletionBlockers } from '@/server/services/userDeletionService';
import { createManagerAccountWithSetupInvite } from '@/server/services/managerAccountService';

const userPaths = () => {
  revalidatePath('/admin/users');
  revalidatePath('/admin/dashboard');
  revalidatePath('/profile');
  revalidatePath('/operator/requests');
  revalidatePath('/manager/requests');
  revalidatePath('/manager/operators');
    revalidatePath('/manager/schedules');
  revalidatePath('/operator/roster');
};

const OPERATOR_INITIAL_PASSWORD = 'Operator123!';
const OPERATOR_PASSWORD_POLICY_KEY = 'operatorInitialPasswordPolicyVersion';
const OPERATOR_PASSWORD_POLICY_VERSION = '2026-11-26-v1';

async function usernameIsTaken(username: string, excludeUserId?: string): Promise<boolean> {
  const existing = await prisma.user.findFirst({
    where: {
      username: username.toLowerCase(),
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
    },
    select: { id: true },
  });
  return Boolean(existing);
}

export async function createAdminUserAction(input: AdminUserCreateInput) {
  try {
    const admin = await requireAdmin();
    const parsed = adminUserCreateSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message || 'Input tidak valid.' };

    const { password, confirmPassword, ...data } = parsed.data;
    if (password !== confirmPassword) {
      return { success: false, error: 'Konfirmasi kata sandi tidak sama.' };
    }

    const username = data.username.trim().toLowerCase();
    if (await usernameIsTaken(username)) {
      return { success: false, error: `Username @${username} sudah digunakan. Pilih username lain.` };
    }

    const operatorPasswordHash = data.role === 'OPERATOR'
      ? await bcrypt.hash(OPERATOR_INITIAL_PASSWORD, 12)
      : await bcrypt.hash(password, 12);
    const user = await prisma.user.create({
      data: {
        name: data.name.trim(),
        username,
        email: data.email?.trim() || null,
        employeeId: data.employeeId.trim(),
        role: data.role,
        position: data.position.trim(),
        isActive: data.isActive,
        departmentId: data.departmentId || null,
        team: data.team?.trim().toUpperCase() || null,
        phone: data.phone?.trim() || null,
        avatarUrl: data.avatarUrl || null,
        passwordHash: operatorPasswordHash,
        mustChangePassword: data.role === 'OPERATOR',
      },
    });

    await recordAuditLog({
      userId: admin.id,
      action: 'ADMIN_CREATE_USER',
      entity: 'User',
      entityId: user.id,
      metadata: { username: user.username, role: user.role, email: user.email, team: user.team },
    });
    userPaths();
    return {
      success: true,
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        email: user.email,
        employeeId: user.employeeId,
        role: user.role,
        position: user.position,
        isActive: user.isActive,
        departmentId: user.departmentId,
      },
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('Unique constraint')) {
      return { success: false, error: 'Username, email, atau Employee ID sudah digunakan.' };
    }
    return { success: false, error: 'Gagal membuat akun.' };
  }
}

/** Create a Manager through User Management without collecting or exposing a password. */
export async function createManagerSetupInviteAction(input: unknown) {
  try {
    const admin = await requireAdmin();
    const result = await createManagerAccountWithSetupInvite(admin.id, input);
    userPaths();
    return { success: true as const, ...result };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('sudah ada') || message.includes('sudah digunakan') || message.includes('minimal') || message.includes('tidak valid')) return { success: false, error: message };
    if (message.includes('Unique constraint')) return { success: false, error: 'Username, email, atau Employee ID sudah digunakan.' };
    return { success: false, error: 'Gagal membuat akun Manager dengan tautan setup.' };
  }
}

export async function updateAdminUserAction(input: AdminUserUpdateInput) {
  try {
    const admin = await requireAdmin();
    const parsed = adminUserUpdateSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message || 'Input tidak valid.' };

    const { id, username, ...data } = parsed.data;
    if (id === admin.id && !data.isActive) return { success: false, error: 'Anda tidak dapat menonaktifkan akun sendiri.' };
    if (id === admin.id && data.role && data.role !== 'ADMIN') {
      return { success: false, error: 'Anda tidak dapat menurunkan role akun sendiri.' };
    }

    const existing = await prisma.user.findUnique({
      where: { id },
      select: { name: true, role: true, username: true, team: true, archivedAt: true },
    });
    if (!existing) return { success: false, error: 'Akun tidak ditemukan.' };
    if (existing.archivedAt) return { success: false, error: 'Akun ini sudah dihapus.' };

    if (data.role === 'ADMIN' && existing.role !== 'ADMIN') {
      return { success: false, error: 'Sistem hanya memiliki 1 ADMIN utama. Role tidak dapat diubah menjadi ADMIN.' };
    }
    if (existing.role === 'ADMIN' && data.role && data.role !== 'ADMIN') {
      return { success: false, error: 'ADMIN utama tidak dapat diubah role-nya.' };
    }
    await assertNoPendingLeaveRequestsForRoutingChange(
      id,
      data.team === undefined ? existing.team : data.team.trim().toUpperCase() || null,
      data.role || existing.role
    );

    const normalizedUsername = username.trim().toLowerCase();
    if (await usernameIsTaken(normalizedUsername, id)) {
      return { success: false, error: `Username @${normalizedUsername} sudah digunakan.` };
    }

    const usernameValidation = usernameSchema.safeParse(normalizedUsername);
    if (!usernameValidation.success) {
      return { success: false, error: usernameValidation.error.issues[0]?.message || 'Username tidak valid.' };
    }

    const user = await prisma.user.update({
      where: { id },
      data: {
        ...data,
        ...(data.team !== undefined ? { team: data.team.trim().toUpperCase() || null } : {}),
        username: normalizedUsername,
        email: data.email?.trim() || null,
        departmentId: data.departmentId || null,
        phone: data.phone?.trim() || null,
        avatarUrl: data.avatarUrl || null,
      },
    });

    await recordAuditLog({
      userId: admin.id,
      action: 'ADMIN_UPDATE_USER',
      entity: 'User',
      entityId: user.id,
      metadata: { username: user.username, role: user.role, isActive: user.isActive, team: user.team },
    });
    userPaths();
    return {
      success: true,
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        email: user.email,
        employeeId: user.employeeId,
        role: user.role,
        position: user.position,
        isActive: user.isActive,
        departmentId: user.departmentId,
      },
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '';
    if (message.startsWith('Tim atau role akun tidak dapat diubah')) {
      return { success: false, error: message };
    }
    if (message.includes('Unique constraint')) {
      return { success: false, error: 'Username, email, atau Employee ID sudah digunakan.' };
    }
    return { success: false, error: 'Gagal memperbarui akun.' };
  }
}

export async function toggleAdminUserStatusAction(id: string) {
  try {
    const admin = await requireAdmin();
    if (id === admin.id) return { success: false, error: 'Anda tidak dapat menonaktifkan akun sendiri.' };
    const current = await prisma.user.findUnique({ where: { id }, select: { isActive: true, email: true, username: true, archivedAt: true } });
    if (!current) return { success: false, error: 'Akun tidak ditemukan.' };
    if (current.archivedAt) return { success: false, error: 'Akun ini sudah dihapus.' };

    const user = await prisma.user.update({
      where: { id },
      data: { isActive: !current.isActive },
      select: { id: true, name: true, username: true, isActive: true },
    });
    await recordAuditLog({
      userId: admin.id,
      action: user.isActive ? 'ADMIN_ENABLE_USER' : 'ADMIN_DISABLE_USER',
      entity: 'User',
      entityId: id,
      metadata: { username: current.username, email: current.email },
    });
    userPaths();
    return { success: true, user };
  } catch {
    return { success: false, error: 'Gagal mengubah status akun.' };
  }
}

export async function resetAdminUserPasswordAction(input: { id: string; password: string }) {
  try {
    const admin = await requireAdmin();
    const parsed = adminPasswordResetSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message || 'Input tidak valid.' };
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    await prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: parsed.data.id },
        select: { id: true, name: true, username: true, archivedAt: true },
      });
      if (!target) throw new Error('Akun tidak ditemukan.');
      if (target.archivedAt) throw new Error('Akun ini sudah dihapus.');
      await tx.user.update({
        where: { id: target.id },
        data: { passwordHash, mustChangePassword: true },
      });
      const auditLog = await recordAuditLog({
        userId: admin.id,
        action: 'ADMIN_RESET_PASSWORD',
        entity: 'User',
        entityId: target.id,
        metadata: { username: target.username, name: target.name },
      }, tx);
      if (!auditLog) throw new Error('Gagal mencatat audit perubahan kata sandi.');
      return target;
    });
    userPaths();
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error && ['Akun tidak ditemukan.', 'Akun ini sudah dihapus.'].includes(error.message)
        ? error.message
        : 'Gagal mereset kata sandi.',
    };
  }
}

export async function setStandardInitialPasswordAction(input: { password: string; confirmPassword: string }) {
  try {
    const admin = await requireAdmin();
    if (input.password !== OPERATOR_INITIAL_PASSWORD || input.confirmPassword !== OPERATOR_INITIAL_PASSWORD) {
      return { success: false, error: 'Password awal Operator sudah ditetapkan dan tidak dapat diubah dari fitur ini.' };
    }
    const passwordHash = await bcrypt.hash(OPERATOR_INITIAL_PASSWORD, 12);
    const affected = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('operator-initial-password-policy'))`;
      const policy = await tx.systemSetting.findUnique({ where: { key: OPERATOR_PASSWORD_POLICY_KEY }, select: { value: true } });
      // The first run initializes every Operator; later runs only retry accounts
      // that still require their initial password, preserving private passwords.
      const result = await tx.user.updateMany({
        where: { role: 'OPERATOR', ...(policy?.value === OPERATOR_PASSWORD_POLICY_VERSION ? { mustChangePassword: true } : {}) },
        data: { passwordHash, mustChangePassword: true },
      });
      await tx.systemSetting.upsert({
        where: { key: OPERATOR_PASSWORD_POLICY_KEY },
        create: { key: OPERATOR_PASSWORD_POLICY_KEY, value: OPERATOR_PASSWORD_POLICY_VERSION },
        update: { value: OPERATOR_PASSWORD_POLICY_VERSION },
      });
      const audit = await recordAuditLog({
        userId: admin.id,
        action: 'ADMIN_SET_STANDARD_INITIAL_PASSWORD',
        entity: 'User',
        metadata: { affectedAccounts: result.count, role: 'OPERATOR' },
      }, tx);
      if (!audit) throw new Error('Audit gagal.');
      return result.count;
    });
    userPaths();
    return { success: true, affected };
  } catch (error) {
    return { success: false, error: error instanceof Error && error.message === 'Audit gagal.' ? error.message : 'Gagal menerapkan password awal standar.' };
  }
}

export async function deleteAdminUserAction(id: string) {
  try {
    const admin = await requireAdmin();
    if (id === admin.id) return { success: false, error: 'Anda tidak dapat menghapus akun sendiri.' };
    const result = await prisma.$transaction(async (tx) => {
      // Lock the row so deletion and historical snapshot are atomic under concurrent requests.
      await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
      const target = await tx.user.findUnique({
        where: { id },
        select: {
          id: true, isActive: true, email: true, username: true, name: true, role: true, employeeId: true,
          position: true, phone: true, avatarUrl: true, team: true, joinedDate: true, departmentId: true, archivedAt: true,
        },
      });
      if (!target) return { success: false as const, error: 'Akun tidak ditemukan.' };
      if (target.role === 'ADMIN') return { success: false as const, error: 'ADMIN utama tidak boleh dihapus.' };
      if (target.archivedAt) return { success: true as const, archived: true, alreadyArchived: true, user: { id: target.id, username: target.username, name: target.name } };

      const blockers = await getUserDeletionBlockers(id, tx);
      const scheduleCount = await tx.schedule.count({ where: { userId: id } });
      const archivedAt = new Date();
      await tx.archivedUserIdentity.create({
        data: {
          userId: target.id, username: target.username, name: target.name, email: target.email,
          employeeId: target.employeeId, role: target.role, position: target.position, phone: target.phone,
          avatarUrl: target.avatarUrl, team: target.team, joinedDate: target.joinedDate,
          departmentId: target.departmentId, archivedById: admin.id, archivedAt,
          relatedData: { blockers, scheduleCount } as unknown as Prisma.InputJsonValue,
        },
      });
      // The User row remains as a relation-safe historical tombstone. Remove all usable
      // login credentials and contact profile; keep attribution fields for existing joins.
      const unusablePasswordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 12);
      await tx.user.update({
        where: { id: target.id },
        data: {
          username: 'deleted.' + target.id, email: null, passwordHash: unusablePasswordHash,
          mustChangePassword: false, isActive: false, phone: null, avatarUrl: null,
          departmentId: null, archivedAt,
        },
      });
      const [reviewerRefs, teamLeadRefs, managerRefs, leadOperatorRefs, globalLeadRefs] = await Promise.all([
        tx.teamConfig.updateMany({ where: { reviewerId: target.id }, data: { reviewerId: null } }),
        tx.teamConfig.updateMany({ where: { teamLeadId: target.id }, data: { teamLeadId: null } }),
        tx.teamConfig.updateMany({ where: { managerId: target.id }, data: { managerId: null } }),
        tx.teamConfig.updateMany({ where: { leadOperatorId: target.id }, data: { leadOperatorId: null } }),
        tx.globalApprovalConfig.updateMany({ where: { teamLeadId: target.id }, data: { teamLeadId: null } }),
      ]);
      const auditLog = await recordAuditLog({
        userId: admin.id,
        action: 'ADMIN_DELETE_USER',
        entity: 'User',
        entityId: target.id,
        metadata: {
          mode: 'credential-and-profile-removal-with-history-archive', username: target.username, email: target.email, name: target.name,
          employeeId: target.employeeId, role: target.role, schedulesRetained: scheduleCount,
          relatedOperationalData: blockers,
          activeApprovalAssignmentsCleared: reviewerRefs.count + teamLeadRefs.count + managerRefs.count + leadOperatorRefs.count + globalLeadRefs.count,
        },
      }, tx);
      if (!auditLog) throw new Error('Gagal mencatat audit arsip akun.');
      return { success: true as const, archived: true, alreadyArchived: false, relatedData: blockers, user: { id: target.id, username: target.username, name: target.name } };
    }, { maxWait: 10000, timeout: 30000 });
    if (!result.success) return result;
    userPaths();
    return result;
  } catch (error) {
    console.error('Failed to delete admin user:', error);
    return { success: false, error: 'Penghapusan akun gagal. Transaksi dibatalkan dan data historis tidak diubah.' };
  }
}

export async function getAdminUserDeletionPreviewAction(id: string) {
  try {
    await requireAdmin();
    const target = await prisma.user.findUnique({ where: { id }, select: { id: true, archivedAt: true } });
    if (!target) return { success: false as const, error: 'Akun tidak ditemukan.' };
    if (target.archivedAt) return { success: false as const, error: 'Akun ini sudah dihapus.' };
    const relatedData = await getUserDeletionBlockers(id);
    return { success: true as const, relatedData };
  } catch {
    return { success: false as const, error: 'Gagal memeriksa relasi historis akun.' };
  }
}
