import { randomUUID } from 'node:crypto';
import { Prisma, ScheduleStatus } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from './auditService';

export type MonthlyRosterShift = 'PAGI' | 'MALAM' | 'LIBUR' | 'OFF';
export interface MonthlyRosterInput {
  year: number;
  month: number;
  team: 'A' | 'B' | 'C' | null;
  operatorId: string;
  shifts: { date: string; status: MonthlyRosterShift }[];
  confirmExisting?: boolean;
}

const pad2 = (value: number) => String(value).padStart(2, '0');
function monthDates(year: number, month: number) {
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => `${year}-${pad2(month)}-${pad2(index + 1)}`);
}

export async function saveMonthlyRoster(input: MonthlyRosterInput, actorId: string) {
  if (!Number.isInteger(input.year) || input.year < 2000 || input.year > 2100) throw new Error('Tahun jadwal tidak valid.');
  if (!Number.isInteger(input.month) || input.month < 1 || input.month > 12) throw new Error('Bulan jadwal tidak valid.');
  if (!['A', 'B', 'C', null].includes(input.team)) throw new Error('Tim harus A, B, C, atau Tanpa Tim.');

  const dates = monthDates(input.year, input.month);
  if (!Array.isArray(input.shifts) || input.shifts.length !== dates.length) throw new Error('Jadwal harus mengisi seluruh tanggal pada bulan terpilih.');
  const shiftsByDate = new Map(input.shifts.map((entry) => [entry.date, entry.status]));
  if (shiftsByDate.size !== dates.length || dates.some((date) => !shiftsByDate.has(date))) throw new Error('Tanggal jadwal tidak lengkap atau duplikat.');
  if (input.shifts.some((entry) => !['PAGI', 'MALAM', 'LIBUR', 'OFF'].includes(entry.status))) throw new Error('Status shift tidak valid.');
  if (input.team === null && input.shifts.some((entry) => entry.status !== 'OFF')) throw new Error('Operator tanpa tim harus berstatus OFF pada seluruh tanggal.');

  const [operator, shifts, location, teamOperators] = await Promise.all([
    prisma.user.findFirst({ where: { id: input.operatorId, role: 'OPERATOR', isActive: true, archivedAt: null }, select: { id: true, name: true, username: true, employeeId: true, position: true, team: true } }),
    prisma.shift.findMany({ where: { code: { in: ['ORF_PAGI', 'ORF_MALAM', 'ORF_OFF', 'ORF_OTHER'] }, isActive: true }, select: { id: true, code: true } }),
    prisma.location.findFirst({ where: { code: 'ORF-MKG' }, select: { id: true } }),
    input.team ? prisma.user.findMany({ where: { role: 'OPERATOR', team: input.team }, select: { id: true } }) : Promise.resolve([]),
  ]);
  if (!operator) throw new Error('Operator aktif tidak ditemukan. Muat ulang daftar operator.');
  if (!location) throw new Error('Lokasi ORF-MKG tidak tersedia.');
  const shiftIds = new Map(shifts.map((shift) => [shift.code, shift.id]));
  const neededCodes = new Set(input.shifts.map(({ status }) => status === 'PAGI' ? 'ORF_PAGI' : status === 'MALAM' ? 'ORF_MALAM' : status === 'LIBUR' ? 'ORF_OFF' : 'ORF_OTHER'));
  for (const code of neededCodes) if (!shiftIds.has(code)) throw new Error(`Kode jadwal ${code} belum dikonfigurasi.`);

  const startDate = dates[0];
  const endDate = dates[dates.length - 1];
  const teamUserIds = teamOperators.map(({ id }) => id);
  const existingWhere: Prisma.ScheduleWhereInput = {
    date: { gte: startDate, lte: endDate },
    OR: input.team
      ? [{ operatorTeamSnapshot: input.team }, { operatorTeamSnapshot: null, userId: { in: teamUserIds } }]
      : [{ operatorTeamSnapshot: null, user: { is: { team: null } } }],
  };
  const rows = input.shifts.map(({ date, status }) => {
    const shiftCode = status === 'PAGI' ? 'ORF_PAGI' : status === 'MALAM' ? 'ORF_MALAM' : status === 'LIBUR' ? 'ORF_OFF' : 'ORF_OTHER';
    return {
      id: randomUUID(), userId: operator.id, date, shiftId: shiftIds.get(shiftCode)!, locationId: location.id,
      status: status === 'PAGI' || status === 'MALAM' ? ScheduleStatus.WORK : ScheduleStatus.OFF,
      sourceShiftLabel: status === 'OFF' ? 'OFF' : null,
      notes: input.team ? `Roster ORF | Team ${input.team}` : 'Roster ORF | NO_TEAM',
      operatorNameSnapshot: operator.name, operatorEmployeeIdSnapshot: operator.employeeId,
      operatorTeamSnapshot: input.team, operatorPositionSnapshot: operator.position,
    };
  });

  return prisma.$transaction(async (tx) => {
    const existingTeamCount = await tx.schedule.count({ where: existingWhere });
    const existingOperatorCount = await tx.schedule.count({ where: { userId: operator.id, date: { gte: startDate, lte: endDate } } });
    if ((existingTeamCount > 0 || existingOperatorCount > 0) && !input.confirmExisting) {
      return { needsConfirmation: true as const, existingTeamCount, existingOperatorCount };
    }
    const values = rows.map((row) => Prisma.sql`(
      ${row.id}, ${row.userId}, ${row.operatorNameSnapshot}, ${row.operatorEmployeeIdSnapshot},
      ${row.operatorTeamSnapshot}, ${row.operatorPositionSnapshot}, ${row.sourceShiftLabel},
      ${row.shiftId}, ${row.locationId}, ${row.date}, ${row.status}::"ScheduleStatus",
      ${row.notes}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    )`);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "Schedule" (
        "id", "userId", "operatorNameSnapshot", "operatorEmployeeIdSnapshot", "operatorTeamSnapshot",
        "operatorPositionSnapshot", "sourceShiftLabel", "shiftId", "locationId", "date", "status", "notes", "createdAt", "updatedAt"
      ) VALUES ${Prisma.join(values)}
      ON CONFLICT ("userId", "date") DO UPDATE SET
        "operatorNameSnapshot" = EXCLUDED."operatorNameSnapshot",
        "operatorEmployeeIdSnapshot" = EXCLUDED."operatorEmployeeIdSnapshot",
        "operatorTeamSnapshot" = EXCLUDED."operatorTeamSnapshot",
        "operatorPositionSnapshot" = EXCLUDED."operatorPositionSnapshot",
        "sourceShiftLabel" = EXCLUDED."sourceShiftLabel",
        "shiftId" = EXCLUDED."shiftId", "locationId" = EXCLUDED."locationId",
        "status" = EXCLUDED."status", "notes" = EXCLUDED."notes", "updatedAt" = CURRENT_TIMESTAMP
    `);

    const audit = await recordAuditLog({
      userId: actorId, action: 'SAVE_MONTHLY_OPERATOR_ROSTER', entity: 'Schedule',
      entityId: `${input.year}-${pad2(input.month)}:${input.team ?? 'NO_TEAM'}:${operator.id}`,
      metadata: { year: input.year, month: input.month, team: input.team, operatorId: operator.id, operatorName: operator.name, rowCount: rows.length, updated: existingOperatorCount, created: rows.length - existingOperatorCount },
    }, tx);
    if (!audit) throw new Error('Gagal mencatat audit jadwal bulanan; perubahan dibatalkan.');
    return { needsConfirmation: false as const, created: rows.length - existingOperatorCount, updated: existingOperatorCount, total: rows.length };
  }, { maxWait: 10000, timeout: 30000 });
}
