'use server';

import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth/session';
import { generateAnnualRoster, previewAnnualRoster } from '@/server/services/annualRosterService';

function validateYears(sourceYear: number, targetYear: number) {
  return Number.isInteger(sourceYear) && Number.isInteger(targetYear) && sourceYear >= 2020 && targetYear <= 2100 && targetYear >= 2020 && sourceYear <= 2100 && sourceYear !== targetYear;
}

export async function previewAnnualRosterAction(sourceYear: number, targetYear: number) {
  try {
    await requireRole(['ADMIN']);
    if (!validateYears(sourceYear, targetYear)) return { success: false as const, error: 'Pilih tahun sumber dan tujuan yang berbeda (2020–2100).' };
    return { success: true as const, preview: await previewAnnualRoster(sourceYear, targetYear) };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Gagal memuat pola jadwal.' };
  }
}

export async function generateAnnualRosterAction(sourceYear: number, targetYear: number, mapping: Record<string, string>) {
  try {
    const admin = await requireRole(['ADMIN']);
    if (!validateYears(sourceYear, targetYear)) return { success: false as const, error: 'Pilih tahun sumber dan tujuan yang berbeda (2020–2100).' };
    if (!mapping || typeof mapping !== 'object' || Object.keys(mapping).length > 100) return { success: false as const, error: 'Pemetaan operator tidak valid.' };
    const result = await generateAnnualRoster(sourceYear, targetYear, mapping, admin.id);
    revalidatePath('/manager/jadwal-operator');
    revalidatePath('/operator/jadwal-saya');
    revalidatePath('/operator/roster');
    return { success: true as const, result };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Gagal membuat jadwal tahunan.' };
  }
}
