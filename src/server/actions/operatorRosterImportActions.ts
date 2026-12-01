'use server';

import { ScheduleStatus } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/server/services/auditService';
import { upsertRosterPlanEntries, upsertStandardRosterSchedules, type RosterPlanEntryWrite, type StandardRosterScheduleWrite } from '@/server/services/operatorRosterImportService';

export type OperatorRosterPlan = 'STANDARD' | 'TA2026' | 'RAFI';

export interface OperatorRosterImportRecord {
  planKey: OperatorRosterPlan;
  sourceTab: string;
  sourceRow: number;
  date: string;
  operatorName: string;
  team: string | null;
  position: string | null;
  shiftCode: string;
}

const ALLOWED_TABS = new Set([
  'Jan-Feb', 'Mar-Apr', 'Mar-Apr (2)', 'Mei-Juni', 'Juli-Ags', 'Juli-Ags (2)',
  'Sptm-Oktbr', 'Nov-Des', 'TA 2026', 'Jadwal RAFI',
]);

function normalizeName(name: string) {
  return name.trim().replace(/\*/g, '').replace(/\([^)]*\)/g, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function validateRecords(value: unknown): { records: OperatorRosterImportRecord[]; errors: string[] } {
  if (!Array.isArray(value) || value.length === 0 || value.length > 6000) {
    return { records: [], errors: ['Jumlah data tidak valid (maksimal 6000 shift harian).'] };
  }
  const errors: string[] = [];
  const records: OperatorRosterImportRecord[] = [];
  const sourceKeys = new Set<string>();
  const personDateKeys = new Set<string>();
  for (const [index, raw] of value.entries()) {
    const r = raw as Partial<OperatorRosterImportRecord>;
    const rowLabel = `Baris data ${index + 1}`;
    if (!['STANDARD', 'TA2026', 'RAFI'].includes(String(r.planKey)) || !ALLOWED_TABS.has(String(r.sourceTab))) {
      errors.push(`${rowLabel}: tab atau jenis roster tidak valid.`);
      continue;
    }
    if (!Number.isInteger(r.sourceRow) || (r.sourceRow ?? 0) < 1) errors.push(`${rowLabel}: nomor baris sumber tidak valid.`);
    if (typeof r.date !== 'string' || !/^2026-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(r.date)) errors.push(`${rowLabel}: tanggal harus tanggal valid tahun 2026.`);
    else {
      const [year, month, day] = r.date.split('-').map(Number);
      if (new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) !== r.date) errors.push(`${rowLabel}: tanggal tidak ada di kalender.`);
    }
    if (typeof r.operatorName !== 'string' || r.operatorName.trim().length < 2 || r.operatorName.length > 140) errors.push(`${rowLabel}: nama operator tidak valid.`);
    if (r.team !== null && (typeof r.team !== 'string' || r.team.length > 30)) errors.push(`${rowLabel}: team tidak valid.`);
    if (r.position !== null && (typeof r.position !== 'string' || r.position.length > 100)) errors.push(`${rowLabel}: keterangan posisi tidak valid.`);
    if (typeof r.shiftCode !== 'string' || !r.shiftCode.trim() || r.shiftCode.length > 80) errors.push(`${rowLabel}: kode shift kosong atau terlalu panjang.`);
    if (typeof r.sourceRow !== 'number' || typeof r.date !== 'string' || typeof r.operatorName !== 'string' || typeof r.shiftCode !== 'string') continue;
    const record = {
      planKey: r.planKey as OperatorRosterPlan,
      sourceTab: r.sourceTab!,
      sourceRow: r.sourceRow,
      date: r.date,
      operatorName: r.operatorName.trim(),
      team: typeof r.team === 'string' && r.team.trim() ? r.team.trim() : null,
      position: typeof r.position === 'string' && r.position.trim() ? r.position.trim() : null,
      shiftCode: r.shiftCode.trim(),
    };
    const sourceKey = `${record.planKey}|${record.sourceTab}|${record.sourceRow}|${record.date}`;
    if (sourceKeys.has(sourceKey)) errors.push(`${rowLabel}: baris tanggal duplikat dari sumber.`);
    sourceKeys.add(sourceKey);
    const personDateKey = `${record.planKey}|${normalizeName(record.operatorName)}|${record.date}`;
    if (personDateKeys.has(personDateKey)) errors.push(`${rowLabel}: operator memiliki lebih dari satu kode shift pada tanggal yang sama.`);
    personDateKeys.add(personDateKey);
    records.push(record);
  }
  return { records, errors: errors.slice(0, 100) };
}

async function resolveImportUsers(records: OperatorRosterImportRecord[]) {
  const users = await prisma.user.findMany({
    where: { role: 'OPERATOR', isActive: true },
    select: { id: true, name: true, employeeId: true, position: true, team: true },
  });
  const byName = new Map<string, (typeof users)[number][]>();
  for (const user of users) {
    const key = normalizeName(user.name);
    byName.set(key, [...(byName.get(key) ?? []), user]);
  }
  const mapped = new Map<string, (typeof users)[number]>();
  const snapshots = new Set<string>();
  for (const record of records) {
    const key = normalizeName(record.operatorName);
    const matches = byName.get(key) ?? [];
    if (matches.length === 1) mapped.set(key, matches[0]);
    else snapshots.add(record.operatorName);
  }
  return { users, byName, mapped, snapshots: Array.from(snapshots).sort() };
}

export async function previewOperatorRosterImportAction(input: unknown) {
  try {
    await requireRole(['ADMIN']);
    const { records, errors } = validateRecords(input);
    if (errors.length) return { success: false as const, errors };
    const resolved = await resolveImportUsers(records);
    const standard = records.filter((r) => r.planKey === 'STANDARD');
    const scenarios = records.filter((r) => r.planKey !== 'STANDARD');
    const shifts: Record<string, number> = {};
    for (const row of records) shifts[row.shiftCode] = (shifts[row.shiftCode] ?? 0) + 1;
    const standardUserIds = standard.map((row) => resolved.mapped.get(normalizeName(row.operatorName))?.id).filter((id): id is string => Boolean(id));
    const existing = standardUserIds.length
      ? await prisma.schedule.count({ where: { userId: { in: Array.from(new Set(standardUserIds)) }, date: { in: standard.map((r) => r.date) } } })
      : 0;
    return {
      success: true as const,
      total: records.length,
      standard: standard.length,
      ta: records.filter((r) => r.planKey === 'TA2026').length,
      rafi: records.filter((r) => r.planKey === 'RAFI').length,
      mappedOperatorNames: resolved.mapped.size,
      rosterOnlyNames: resolved.snapshots,
      shifts,
      existingScheduleRows: existing,
      newScheduleRows: Math.max(0, standard.length - existing),
      scenarioRows: scenarios.length,
    };
  } catch {
    return { success: false as const, errors: ['Gagal memvalidasi data roster.'] };
  }
}

function statusForShift(code: string): { shiftCode: string; status: ScheduleStatus; sourceShiftLabel: string | null } {
  const normalized = code.trim().toLocaleLowerCase('id');
  if (normalized === 'pg' || normalized === 'pagi') return { shiftCode: 'ORF_PAGI', status: ScheduleStatus.WORK, sourceShiftLabel: code === 'Pg' ? null : code };
  if (normalized === 'mlm' || normalized === 'malam') return { shiftCode: 'ORF_MALAM', status: ScheduleStatus.WORK, sourceShiftLabel: code === 'Mlm' ? null : code };
  if (normalized === 'off' || normalized === 'óff' || normalized === 'libur') return { shiftCode: 'ORF_OFF', status: ScheduleStatus.OFF, sourceShiftLabel: code === 'Off' ? null : code };
  if (/^pg\s*\//i.test(code)) return { shiftCode: 'ORF_PAGI', status: ScheduleStatus.WORK, sourceShiftLabel: code };
  return { shiftCode: 'ORF_OTHER', status: ScheduleStatus.WORK, sourceShiftLabel: code };
}

function notesForRoster(record: OperatorRosterImportRecord) {
  const parts = ['Roster ORF'];
  if (record.team) parts.push(`Team ${record.team}`);
  if (record.position) parts.push(record.position);
  if (record.operatorName.includes('*')) parts.push('HSSE Marshall');
  return parts.join(' | ');
}

export async function importOperatorRosterAction(input: unknown) {
  try {
    const admin = await requireRole(['ADMIN']);
    const { records, errors } = validateRecords(input);
    if (errors.length) return { success: false as const, errors };
    const resolved = await resolveImportUsers(records);
    const location = await prisma.location.findFirst({ where: { code: 'ORF-MKG' }, select: { id: true } });
    if (!location) return { success: false as const, errors: ['Lokasi ORF-MKG tidak ditemukan.'] };

    const result = await prisma.$transaction(async (tx) => {
      const shifts = await tx.shift.findMany({ where: { code: { in: ['ORF_PAGI', 'ORF_MALAM', 'ORF_OFF', 'ORF_OTHER'] } }, select: { id: true, code: true } });
      const shiftMap = new Map(shifts.map((s) => [s.code, s.id]));
      if (!shiftMap.has('ORF_OTHER')) {
        const other = await tx.shift.create({
          data: { name: 'OTHER', code: 'ORF_OTHER', startTime: '00:00', endTime: '00:00', durationHours: 0, requiredCount: 0, description: 'Kode non-shift dari sumber roster operator.' },
          select: { id: true, code: true },
        });
        shiftMap.set(other.code, other.id);
      }
      const standardRows: StandardRosterScheduleWrite[] = [];
      const scenarioRows: RosterPlanEntryWrite[] = [];
      for (const record of records) {
        if (record.planKey !== 'STANDARD') {
          scenarioRows.push(record as RosterPlanEntryWrite);
          continue;
        }

        const user = resolved.mapped.get(normalizeName(record.operatorName));
        const mappedShift = statusForShift(record.shiftCode);
        const shiftId = shiftMap.get(mappedShift.shiftCode);
        if (!shiftId) throw new Error(`Shift ${mappedShift.shiftCode} tidak tersedia.`);
        const importSourceKey = `OPERATOR_ROSTER_2026:${record.date}:${user?.id ?? normalizeName(record.operatorName)}:${record.team ?? ''}`;
        standardRows.push({
          userId: user?.id ?? null,
          shiftId,
          locationId: location.id,
          date: record.date,
          status: mappedShift.status,
          notes: notesForRoster(record),
          operatorNameSnapshot: record.operatorName,
          operatorEmployeeIdSnapshot: user?.employeeId ?? null,
          operatorTeamSnapshot: record.team,
          operatorPositionSnapshot: record.position ?? user?.position ?? null,
          importSourceKey,
          sourceShiftLabel: mappedShift.sourceShiftLabel,
        });
      }
      const standardUpserted = await upsertStandardRosterSchedules(tx, standardRows);
      const scenarioUpserted = await upsertRosterPlanEntries(tx, scenarioRows);
      const audit = await recordAuditLog({
        userId: admin.id,
        action: 'IMPORT_OPERATOR_ROSTER_2026',
        entity: 'Schedule',
        metadata: {
          sourceTabs: Array.from(new Set(records.map((r) => r.sourceTab))),
          standardUpserted,
          scenarioUpserted,
          rosterOnlyNames: resolved.snapshots,
        },
      }, tx);
      if (!audit) throw new Error('Gagal mencatat audit import jadwal.');
      return { standardUpserted, scenarioUpserted };
    }, { maxWait: 10000, timeout: 120000 });

    for (const path of ['/manager/jadwal-operator', '/manager/schedules', '/operator/jadwal-saya', '/manager/dashboard', '/operator/dashboard']) revalidatePath(path);
    return { success: true as const, ...result, rosterOnlyNames: resolved.snapshots };
  } catch (error) {
    return { success: false as const, errors: [error instanceof Error ? error.message : 'Gagal mengimpor roster operator.'] };
  }
}
