'use server';

import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth/session';
import {
  bulkCreateSchedules,
  validateImportRows,
  confirmImportRows,
  type ImportRowInput,
} from '../services/bulkScheduleService';
import { sendPersonalNotifications } from '../services/notificationService';
import { saveMonthlyRoster, type MonthlyRosterInput } from '../services/monthlyScheduleService';

// Jadwal resmi hanya berubah lewat import/admin. Manager tetap dapat melihat
// roster dan menyetujui request, tetapi tidak bisa memutasi jadwal langsung.
const ROLES = ['ADMIN'] as const;

function revalidateSchedules() {
  revalidatePath('/manager/schedules');
  revalidatePath('/manager/dashboard');
  revalidatePath('/manager/workforce');
  revalidatePath('/operator/dashboard');
  revalidatePath('/operator/jadwal-saya');
  revalidatePath('/admin/dashboard');
}

export async function saveMonthlyScheduleAction(input: MonthlyRosterInput) {
  try {
    const admin = await requireRole([...ROLES]);
    if (!input || !Array.isArray(input.shifts) || input.shifts.length < 28 || input.shifts.length > 31) {
      return { success: false as const, error: 'Form jadwal bulanan tidak lengkap.' };
    }
    const result = await saveMonthlyRoster(input, admin.id);
    if (result.needsConfirmation) {
      return { success: true as const, needsConfirmation: true as const, existingTeamCount: result.existingTeamCount, existingOperatorCount: result.existingOperatorCount };
    }
    revalidateSchedules();
    revalidatePath('/operator/roster');
    return { success: true as const, needsConfirmation: false as const, result };
  } catch (error: unknown) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Gagal menyimpan jadwal bulanan.' };
  }
}

export interface BulkAddActionInput {
  operatorIds: string[];
  startDate: string;
  endDate: string;
  locationId: string;
  mode: 'SINGLE_SHIFT' | 'PATTERN';
  shiftId?: string;
  patternKey?: 'REGULAR' | 'FIELD';
  patternOffset?: number;
  patternOffsets?: Record<string, number>;
  weekdays?: number[];
  notes?: string;
}

export async function bulkAddSchedulesAction(input: BulkAddActionInput) {
  try {
    const user = await requireRole([...ROLES]);
    if (!Array.isArray(input.operatorIds) || input.operatorIds.length === 0) {
      return { success: false as const, error: 'Pilih minimal satu operator.' };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(input.endDate || '')) {
      return { success: false as const, error: 'Rentang tanggal tidak valid.' };
    }
    if (input.startDate > input.endDate) {
      return { success: false as const, error: 'Tanggal mulai melebihi tanggal selesai.' };
    }
    if (input.mode === 'SINGLE_SHIFT' && !input.shiftId) {
      return { success: false as const, error: 'Shift wajib dipilih.' };
    }
    if (input.mode === 'PATTERN' && !input.patternKey) {
      return { success: false as const, error: 'Work pattern wajib dipilih.' };
    }
    if (input.mode === 'PATTERN' && input.patternKey) {
      const cycleLength = input.patternKey === 'REGULAR' ? 12 : 6;
      for (const operatorId of input.operatorIds) {
        const offset = input.patternOffsets?.[operatorId] ?? input.patternOffset ?? 0;
        if (!Number.isInteger(offset) || offset < 0 || offset >= cycleLength) {
          return { success: false as const, error: `Offset siklus harus berada antara 1 dan ${cycleLength}.` };
        }
      }
    }
    const result = await bulkCreateSchedules({ ...input, creatorId: user.id });
    revalidateSchedules();
    return { success: true as const, result };
  } catch (error: unknown) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Gagal membuat jadwal massal.' };
  }
}

export async function validateImportAction(rows: ImportRowInput[]) {
  try {
    await requireRole([...ROLES]);
    if (!Array.isArray(rows) || rows.length === 0) {
      return { success: false as const, error: 'Tidak ada baris untuk divalidasi.' };
    }
    if (rows.length > 2000) {
      return { success: false as const, error: 'Maksimal 2000 baris per import.' };
    }
    const results = await validateImportRows(rows);
    return { success: true as const, results };
  } catch (error: unknown) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Gagal memvalidasi.' };
  }
}

export async function confirmImportAction(rows: ImportRowInput[], existingMode: 'SKIP' | 'UPDATE' = 'SKIP') {
  try {
    const user = await requireRole([...ROLES]);
    if (!Array.isArray(rows) || rows.length === 0) {
      return { success: false as const, error: 'Tidak ada baris untuk diimport.' };
    }
    if (rows.length > 2000) {
      return { success: false as const, error: 'Maksimal 2000 baris per import.' };
    }
    const result = await confirmImportRows(rows, user.id, existingMode);
    revalidateSchedules();
    return { success: true as const, ...result };
  } catch (error: unknown) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Gagal mengimport jadwal.' };
  }
}

// ============================================================================
// PERSONAL NOTIFICATION (ADMIN/MANAGER → user tertentu)
// ============================================================================

export interface SendNotificationInput {
  recipientIds: string[]; // 1..n user, atau ['ALL_OPERATORS']
  title: string;
  message: string;
  link?: string;
}

export async function sendPersonalNotificationAction(input: SendNotificationInput) {
  try {
    const sender = await requireRole([...ROLES]);
    if (!input.title || input.title.trim().length < 3) {
      return { success: false as const, error: 'Judul minimal 3 karakter.' };
    }
    if (!input.message || input.message.trim().length < 5) {
      return { success: false as const, error: 'Pesan minimal 5 karakter.' };
    }
    if (!Array.isArray(input.recipientIds) || input.recipientIds.length === 0) {
      return { success: false as const, error: 'Pilih minimal satu penerima.' };
    }

    const result = await sendPersonalNotifications({
      senderId: sender.id,
      senderRole: sender.role as 'ADMIN' | 'MANAGER',
      recipientIds: input.recipientIds,
      title: input.title.trim(),
      message: input.message.trim(),
      link: input.link,
    });
    revalidatePath('/manager/notifications');
    revalidatePath('/notifications');
    return { success: true as const, sent: result.sent };
  } catch (error: unknown) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Gagal mengirim notifikasi.' };
  }
}
