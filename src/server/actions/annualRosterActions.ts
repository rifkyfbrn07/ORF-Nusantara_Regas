'use server';

import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth/session';
import { generateAnnualRoster, previewAnnualRoster, type RosterTeam } from '@/server/services/annualRosterService';

export async function previewAnnualRosterAction(sourceYear: number, targetYear: number, assignments: Record<string, RosterTeam | null>, month: number) {
  try {
    await requireRole(['ADMIN']);
    if (targetYear !== 2027 || sourceYear !== 2026) return { success: false as const, error: 'Jadwal 2027 hanya dapat dibuat dari sumber 2026.' };
    if (!assignments || typeof assignments !== 'object' || Object.keys(assignments).length > 100 || !Number.isInteger(month) || month < 1 || month > 12) return { success: false as const, error: 'Data preview tidak valid.' };
    return { success: true as const, preview: await previewAnnualRoster(sourceYear, targetYear, assignments, month) };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Gagal memuat pola jadwal.' };
  }
}

export async function generateAnnualRosterAction(sourceYear: number, targetYear: number, assignments: Record<string, RosterTeam | null>) {
  try {
    const admin = await requireRole(['ADMIN']);
    if (sourceYear !== 2026 || targetYear !== 2027) return { success: false as const, error: 'Jadwal 2027 hanya dapat dibuat dari sumber 2026.' };
    if (!assignments || typeof assignments !== 'object' || Object.keys(assignments).length > 100) return { success: false as const, error: 'Pemetaan tim operator tidak valid.' };
    const result = await generateAnnualRoster(assignments, admin.id);
    revalidatePath('/manager/jadwal-operator');
    revalidatePath('/operator/jadwal-saya');
    revalidatePath('/operator/roster');
    return { success: true as const, result };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Gagal membuat jadwal tahunan.' };
  }
}
