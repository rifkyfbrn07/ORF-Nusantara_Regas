import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/server/services/auditService';

export interface AnnualRosterOperator {
  sourceKey: string;
  name: string;
  team: string | null;
  position: string | null;
  suggestedUserId: string | null;
}

export interface AnnualRosterPreview {
  sourceYear: number;
  targetYear: number;
  sourceScheduleCount: number;
  targetScheduleCount: number;
  sourceOperatorCount: number;
  targetDays: number;
  sourceMissingCells: number;
  operators: AnnualRosterOperator[];
  activeOperators: { id: string; name: string; employeeId: string; team: string | null; position: string }[];
}

function dayCount(year: number) {
  return (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
}

export async function previewAnnualRoster(sourceYear: number, targetYear: number): Promise<AnnualRosterPreview> {
  if (!Number.isInteger(sourceYear) || !Number.isInteger(targetYear) || sourceYear < 2020 || targetYear < 2020 || sourceYear > 2100 || targetYear > 2100 || sourceYear === targetYear) {
    throw new Error('Tahun sumber dan tujuan harus berbeda dan berada pada rentang 2020–2100.');
  }

  const [rows, targetScheduleCount, activeOperators] = await Promise.all([
    prisma.schedule.findMany({
      where: { date: { gte: `${sourceYear}-01-01`, lt: `${sourceYear + 1}-01-01` } },
      select: {
        id: true, date: true, userId: true, operatorNameSnapshot: true, operatorEmployeeIdSnapshot: true,
        operatorTeamSnapshot: true, operatorPositionSnapshot: true, shiftId: true, status: true, notes: true,
        locationId: true, sourceShiftLabel: true, user: { select: { id: true, employeeId: true, name: true, role: true, isActive: true, team: true, position: true } },
      },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
    }),
    prisma.schedule.count({ where: { date: { gte: `${targetYear}-01-01`, lt: `${targetYear + 1}-01-01` } } }),
    prisma.user.findMany({ where: { role: 'OPERATOR', isActive: true }, select: { id: true, name: true, employeeId: true, team: true, position: true }, orderBy: { name: 'asc' } }),
  ]);
  const eligibleRows = rows.filter((row) => row.user?.role === 'OPERATOR' || Boolean(row.operatorNameSnapshot?.trim()));

  const people = new Map<string, AnnualRosterOperator>();
  const occupied = new Set<string>();
  for (const row of eligibleRows) {
    const user = row.user?.role === 'OPERATOR' ? row.user : null;
    const snapshotName = row.operatorNameSnapshot?.trim();
    if (!user && !snapshotName) continue;
    const sourceKey = user ? `user:${user.id}` : `snapshot:${row.operatorEmployeeIdSnapshot || snapshotName}:${row.operatorTeamSnapshot || ''}`;
    const name = snapshotName || user?.name || 'Nama tidak tersedia';
    if (!people.has(sourceKey)) {
      const suggested = user?.isActive ? user.id : activeOperators.find((candidate) => candidate.name.trim().toLocaleLowerCase('id') === name.trim().toLocaleLowerCase('id'))?.id ?? null;
      people.set(sourceKey, {
        sourceKey, name,
        team: row.operatorTeamSnapshot ?? user?.team ?? null,
        position: row.operatorPositionSnapshot ?? user?.position ?? null,
        suggestedUserId: suggested,
      });
    }
    const dateOffset = Math.floor((Date.parse(`${row.date}T00:00:00Z`) - Date.UTC(sourceYear, 0, 1)) / 86_400_000);
    occupied.add(`${dateOffset}:${sourceKey}`);
  }
  const operators = Array.from(people.values()).sort((a, b) => (a.team ?? '').localeCompare(b.team ?? '') || a.name.localeCompare(b.name, 'id'));
  return {
    sourceYear, targetYear, sourceScheduleCount: eligibleRows.length, targetScheduleCount,
    sourceOperatorCount: operators.length, targetDays: dayCount(targetYear),
    sourceMissingCells: Math.max(0, operators.length * dayCount(sourceYear) - occupied.size),
    operators, activeOperators,
  };
}

export async function generateAnnualRoster(sourceYear: number, targetYear: number, mapping: Record<string, string>, actorId: string) {
  const preview = await previewAnnualRoster(sourceYear, targetYear);
  if (preview.sourceScheduleCount === 0 || preview.sourceOperatorCount === 0) throw new Error(`Tidak ada jadwal operator sumber pada ${sourceYear}.`);
  if (preview.targetScheduleCount > 0) throw new Error(`Tahun ${targetYear} sudah memiliki ${preview.targetScheduleCount} jadwal. Tidak ada data yang diubah.`);

  const activeIds = new Set(preview.activeOperators.map((operator) => operator.id));
  const mappedIds = Array.from(new Set(preview.operators.map((operator) => mapping[operator.sourceKey]).filter(Boolean)));
  const missing = preview.operators.filter((operator) => !activeIds.has(mapping[operator.sourceKey]));
  if (missing.length) throw new Error(`Pemetaan operator belum lengkap: ${missing.map((operator) => operator.name).join(', ')}.`);

  const sourceRows = await prisma.schedule.findMany({
    where: { date: { gte: `${sourceYear}-01-01`, lt: `${sourceYear + 1}-01-01` } },
    select: {
      date: true, userId: true, operatorNameSnapshot: true, operatorEmployeeIdSnapshot: true,
      operatorTeamSnapshot: true, operatorPositionSnapshot: true, shiftId: true, status: true,
      notes: true, locationId: true, sourceShiftLabel: true,
      user: { select: { id: true, name: true, employeeId: true, role: true } },
    },
  });
  const keyForRow = (row: typeof sourceRows[number]) => row.user?.role === 'OPERATOR'
    ? `user:${row.user.id}`
    : row.operatorNameSnapshot?.trim()
      ? `snapshot:${row.operatorEmployeeIdSnapshot || row.operatorNameSnapshot.trim()}:${row.operatorTeamSnapshot || ''}`
      : null;
  const sourceByDateAndPerson = new Map<string, typeof sourceRows[number]>();
  for (const row of sourceRows) {
    const key = keyForRow(row);
    if (key) sourceByDateAndPerson.set(`${row.date}:${key}`, row);
  }
  const targetUsers = await prisma.user.findMany({ where: { id: { in: mappedIds }, role: 'OPERATOR', isActive: true }, select: { id: true, name: true, employeeId: true, position: true, team: true } });
  const targetById = new Map(targetUsers.map((user) => [user.id, user]));
  const locationIds = new Set(sourceRows.map((row) => row.locationId));
  const rowsToCreate: {
    userId: string; date: string; shiftId: string; status: typeof sourceRows[number]['status']; notes: string | null;
    locationId: string; operatorNameSnapshot: string; operatorEmployeeIdSnapshot: string; operatorTeamSnapshot: string | null;
    operatorPositionSnapshot: string; sourceShiftLabel: string | null;
  }[] = [];
  const sourceDays = dayCount(sourceYear);
  const targetDays = dayCount(targetYear);
  const targetDayOwners = new Map<string, string>();
  for (let targetOffset = 0; targetOffset < targetDays; targetOffset++) {
    const targetDate = new Date(Date.UTC(targetYear, 0, 1 + targetOffset)).toISOString().slice(0, 10);
    const patternDate = new Date(Date.UTC(sourceYear, 0, 1 + (targetOffset % sourceDays))).toISOString().slice(0, 10);
    for (const operator of preview.operators) {
      const source = sourceByDateAndPerson.get(`${patternDate}:${operator.sourceKey}`);
      if (!source) continue;
      const userId = mapping[operator.sourceKey];
      const targetUser = targetById.get(userId);
      if (!targetUser) throw new Error(`Akun operator tujuan ${userId} tidak lagi aktif. Muat ulang preview.`);
      const targetSlot = `${targetDate}:${userId}`;
      const otherSourceName = targetDayOwners.get(targetSlot);
      if (otherSourceName) throw new Error(`Pemetaan ${otherSourceName} dan ${operator.name} bertabrakan pada ${targetDate}. Pilih pemetaan operator yang berbeda untuk tanggal tersebut.`);
      targetDayOwners.set(targetSlot, operator.name);
      rowsToCreate.push({
        userId, date: targetDate, shiftId: source.shiftId, status: source.status, notes: source.notes,
        locationId: source.locationId, operatorNameSnapshot: targetUser.name, operatorEmployeeIdSnapshot: targetUser.employeeId,
        operatorTeamSnapshot: targetUser.team, operatorPositionSnapshot: targetUser.position, sourceShiftLabel: source.sourceShiftLabel,
      });
    }
  }
  if (!rowsToCreate.length) throw new Error('Pola jadwal tidak menghasilkan entri. Tidak ada data yang disimpan.');
  const locationCount = await prisma.location.count({ where: { id: { in: Array.from(locationIds) } } });
  if (locationCount !== locationIds.size) throw new Error('Lokasi pada pola sumber tidak lengkap. Jadwal tidak dibuat.');

  await prisma.$transaction(async (tx) => {
    const existing = await tx.schedule.count({ where: { date: { gte: `${targetYear}-01-01`, lt: `${targetYear + 1}-01-01` } } });
    if (existing) throw new Error(`Jadwal ${targetYear} sudah dibuat. Tidak ada data yang diubah.`);
    for (let index = 0; index < rowsToCreate.length; index += 500) {
      await tx.schedule.createMany({ data: rowsToCreate.slice(index, index + 500) });
    }
    await recordAuditLog({
      userId: actorId,
      action: 'GENERATE_ANNUAL_OPERATOR_ROSTER',
      entity: 'Schedule',
      entityId: String(targetYear),
      metadata: { sourceYear, targetYear, created: rowsToCreate.length, mappedOperators: preview.operators.length },
    }, tx);
  }, { timeout: 60_000 });
  return { created: rowsToCreate.length, sourceYear, targetYear };
}
