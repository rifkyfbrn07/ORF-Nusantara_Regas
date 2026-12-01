import * as XLSX from 'xlsx';
import { ScheduleStatus } from '@prisma/client';
import { prisma } from '../src/lib/db/prisma';
import { recordAuditLog } from '../src/server/services/auditService';
import { upsertRosterPlanEntries, upsertStandardRosterSchedules, type RosterPlanEntryWrite, type StandardRosterScheduleWrite } from '../src/server/services/operatorRosterImportService';

const workbookPath = 'C:/Users/lapto/Downloads/9. Jadwal Operator 2026.xlsx';
const chosenTabs = ['Jan-Feb', 'Mar-Apr', 'Mei-Juni', 'Juli-Ags', 'Sptm-Oktbr', 'Nov-Des'] as const;
const normalTabs = new Set(chosenTabs);
const isApply = process.argv.includes('--apply');
const periodIndex = process.argv.indexOf('--period');
const applyPeriod = periodIndex >= 0 ? process.argv[periodIndex + 1] : undefined;

interface RosterRow {
  planKey: 'STANDARD' | 'TA2026' | 'RAFI';
  sourceTab: string;
  sourceRow: number;
  date: string;
  operatorName: string;
  team: string | null;
  position: string | null;
  shiftCode: string;
}

function cellText(value: unknown) { return value === null || value === undefined ? '' : String(value).trim(); }
function dateFromSerial(value: unknown): string | null {
  if (typeof value !== 'number') return null;
  const d = XLSX.SSF.parse_date_code(value);
  if (!d || d.y !== 2026) return null;
  return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
}
function normalizeName(name: string) {
  return name.trim().replace(/\*/g, '').replace(/\([^)]*\)/g, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
function parseSheet(wb: XLSX.WorkBook, sourceTab: string, planKey: RosterRow['planKey']): RosterRow[] {
  const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sourceTab], { header: 1, defval: null, raw: true });
  const rows: RosterRow[] = [];
  for (let h = 0; h < grid.length; h++) {
    const header = grid[h];
    if (cellText(header?.[0]).toUpperCase() !== 'TEAM' || cellText(header?.[1]).toLowerCase() !== 'nama operator') continue;
    const dateColumns: { index: number; date: string }[] = [];
    for (let c = 2; c < header.length; c++) {
      const date = dateFromSerial(header[c]);
      if (date) dateColumns.push({ index: c, date });
    }
    if (!dateColumns.length) throw new Error(`Header tanggal tidak ditemukan: ${sourceTab}`);
    let team: string | null = null;
    for (let r = h + 2; r < grid.length; r++) {
      const row = grid[r];
      if (cellText(row?.[0]).toUpperCase() === 'TEAM' || cellText(row?.[0]).toLowerCase() === 'ket:') break;
      const group = cellText(row?.[0]);
      if (group && group.toLowerCase() !== 'bulan:') team = group;
      const operatorName = cellText(row?.[1]);
      if (!operatorName) continue;
      const position = operatorName.match(/\(([^()]*)\)\s*\*?\s*$/)?.[1]?.trim() ?? null;
      for (const day of dateColumns) {
        const shiftCode = cellText(row?.[day.index]);
        if (!shiftCode) continue;
        rows.push({ planKey, sourceTab, sourceRow: r + 3, date: day.date, operatorName, team, position, shiftCode });
      }
    }
  }
  return rows;
}
function statusForShift(code: string) {
  const normalized = code.trim().toLocaleLowerCase('id');
  if (normalized === 'pg' || normalized === 'pagi' || /^pg\s*\//i.test(code)) return { code: 'ORF_PAGI', status: ScheduleStatus.WORK, label: code === 'Pg' ? null : code };
  if (normalized === 'mlm' || normalized === 'malam') return { code: 'ORF_MALAM', status: ScheduleStatus.WORK, label: code === 'Mlm' ? null : code };
  if (normalized === 'off' || normalized === 'óff' || normalized === 'libur') return { code: 'ORF_OFF', status: ScheduleStatus.OFF, label: code === 'Off' ? null : code };
  return { code: 'ORF_OTHER', status: ScheduleStatus.WORK, label: code };
}
function notesFor(row: RosterRow) {
  return ['Roster ORF', row.team ? `Team ${row.team}` : null, row.position, row.operatorName.includes('*') ? 'HSSE Marshall' : null]
    .filter(Boolean).join(' | ');
}
function diffCount(a: XLSX.WorkSheet, b: XLSX.WorkSheet) {
  const ra = XLSX.utils.decode_range(a['!ref'] ?? 'A1:A1'), rb = XLSX.utils.decode_range(b['!ref'] ?? 'A1:A1');
  let count = 0;
  for (let r = Math.min(ra.s.r, rb.s.r); r <= Math.max(ra.e.r, rb.e.r); r++)
    for (let c = Math.min(ra.s.c, rb.s.c); c <= Math.max(ra.e.c, rb.e.c); c++) {
      const cell = XLSX.utils.encode_cell({ r, c });
      if (cellText(a[cell]?.v) !== cellText(b[cell]?.v)) count++;
    }
  return count;
}

async function main() {
  const wb = XLSX.readFile(workbookPath, { cellDates: false });
  const pairs = [
    { first: 'Mar-Apr', second: 'Mar-Apr (2)', selected: 'Mar-Apr' },
    { first: 'Juli-Ags', second: 'Juli-Ags (2)', selected: 'Juli-Ags' },
  ];
  for (const pair of pairs) {
    const count = diffCount(wb.Sheets[pair.first], wb.Sheets[pair.second]);
    if (count === 0 || !normalTabs.has(pair.selected as (typeof chosenTabs)[number])) throw new Error(`Pemilihan tab duplikat tidak valid: ${pair.first}`);
    console.log(`Versi terkonfirmasi: ${pair.selected}; perbedaan isi ${count} nilai.`);
  }
  const rows = [
    ...chosenTabs.flatMap((tab) => parseSheet(wb, tab, 'STANDARD')),
    ...parseSheet(wb, 'TA 2026', 'TA2026'),
    ...parseSheet(wb, 'Jadwal RAFI', 'RAFI'),
  ];
  const keys = new Set<string>();
  for (const row of rows) {
    const key = `${row.planKey}|${row.sourceTab}|${row.sourceRow}|${row.date}`;
    if (keys.has(key)) throw new Error(`Duplikasi data sumber ${key}`);
    keys.add(key);
    if (!/^2026-\d{2}-\d{2}$/.test(row.date) || !row.operatorName || !row.shiftCode) throw new Error(`Data tidak valid ${key}`);
  }

  const [database, users] = await Promise.all([
    prisma.$queryRaw<{ db: string; schema: string }[]>`SELECT current_database() AS db, current_schema() AS schema`,
    prisma.user.findMany({ where: { role: 'OPERATOR', isActive: true }, select: { id: true, name: true, employeeId: true, position: true } }),
  ]);
  const byName = new Map<string, typeof users>();
  for (const user of users) {
    const key = normalizeName(user.name);
    byName.set(key, [...(byName.get(key) ?? []), user]);
  }
  const normalizedRowCount = rows.filter((r) => r.planKey === 'STANDARD').length;
  const exactUsers = new Map<string, (typeof users)[number]>();
  const snapshots = new Set<string>();
  for (const row of rows) {
    const matches = byName.get(normalizeName(row.operatorName)) ?? [];
    if (matches.length === 1) exactUsers.set(normalizeName(row.operatorName), matches[0]);
    else snapshots.add(row.operatorName);
  }
  const codeCounts: Record<string, number> = {};
  const monthCounts: Record<string, number> = {};
  for (const row of rows) {
    codeCounts[row.shiftCode] = (codeCounts[row.shiftCode] ?? 0) + 1;
    monthCounts[`${row.planKey}:${row.date.slice(0, 7)}`] = (monthCounts[`${row.planKey}:${row.date.slice(0, 7)}`] ?? 0) + 1;
  }
  if (!isApply) console.log(JSON.stringify({
    database: database[0],
    sourceTabs: [...chosenTabs, 'TA 2026', 'Jadwal RAFI'],
    totalRecords: rows.length,
    standardScheduleRecords: normalizedRowCount,
    taRecords: rows.filter((r) => r.planKey === 'TA2026').length,
    rafiRecords: rows.filter((r) => r.planKey === 'RAFI').length,
    exactOperatorNamesMapped: exactUsers.size,
    rosterOnlyNames: Array.from(snapshots).sort(),
    codes: codeCounts,
    perPlanMonth: monthCounts,
    mode: isApply ? 'APPLY' : 'PREVIEW',
    applyPeriod: applyPeriod ?? null,
  }, null, 2));
  if (!isApply) return;
  const allPeriods = [...Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`), 'TA2026', 'RAFI'];
  if (applyPeriod && !allPeriods.includes(applyPeriod)) {
    throw new Error('Nilai --period harus 2026-MM, TA2026, atau RAFI.');
  }
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN', isActive: true }, select: { id: true } });
  const location = await prisma.location.findFirst({ where: { code: 'ORF-MKG' }, select: { id: true } });
  if (!admin || !location) throw new Error('Admin aktif atau lokasi ORF-MKG tidak ditemukan.');
  const applyPeriods = applyPeriod ? [applyPeriod] : allPeriods;
  for (const period of applyPeriods) {
  const batchRows = rows.filter((row) => row.planKey === 'STANDARD'
    ? row.date.slice(0, 7) === period
    : row.planKey === period);
  if (batchRows.length === 0) throw new Error(`Tidak ada data untuk periode ${period}.`);
  console.log('BATCH', JSON.stringify({ period, records: batchRows.length, mode: 'APPLY' }));
  const batchSourceKeys = batchRows.filter((row) => row.planKey === 'STANDARD').map((row) => {
    const user = exactUsers.get(normalizeName(row.operatorName));
    return `OPERATOR_ROSTER_2026:${row.date}:${user?.id ?? normalizeName(row.operatorName)}:${row.team ?? ''}`;
  });
  const txResult = await prisma.$transaction(async (tx) => {
    const shiftMap = new Map((await tx.shift.findMany({ where: { code: { in: ['ORF_PAGI', 'ORF_MALAM', 'ORF_OFF', 'ORF_OTHER'] } }, select: { id: true, code: true } })).map((s) => [s.code, s.id]));
    if (!shiftMap.has('ORF_OTHER')) {
      const other = await tx.shift.create({ data: { name: 'OTHER', code: 'ORF_OTHER', startTime: '00:00', endTime: '00:00', durationHours: 0, requiredCount: 0, description: 'Kode non-shift dari sumber roster operator.' }, select: { code: true, id: true } });
      shiftMap.set(other.code, other.id);
    }
    const standardRows: StandardRosterScheduleWrite[] = [];
    const scenarioRows: RosterPlanEntryWrite[] = [];
    for (const row of batchRows) {
      if (row.planKey !== 'STANDARD') {
        scenarioRows.push({ ...row, planKey: row.planKey as 'TA2026' | 'RAFI' });
        continue;
      }
      const user = exactUsers.get(normalizeName(row.operatorName));
      const mapped = statusForShift(row.shiftCode);
      const shiftId = shiftMap.get(mapped.code);
      if (!shiftId) throw new Error(`Shift ${mapped.code} belum tersedia.`);
      const sourceKey = `OPERATOR_ROSTER_2026:${row.date}:${user?.id ?? normalizeName(row.operatorName)}:${row.team ?? ''}`;
      standardRows.push({
        userId: user?.id ?? null,
        shiftId,
        locationId: location.id,
        date: row.date,
        status: mapped.status,
        notes: notesFor(row),
        operatorNameSnapshot: row.operatorName,
        operatorEmployeeIdSnapshot: user?.employeeId ?? null,
        operatorTeamSnapshot: row.team,
        operatorPositionSnapshot: row.position ?? user?.position ?? null,
        importSourceKey: sourceKey,
        sourceShiftLabel: mapped.label,
      });
    }
    const standardUpserted = await upsertStandardRosterSchedules(tx, standardRows);
    const scenarioUpserted = await upsertRosterPlanEntries(tx, scenarioRows);
    const audit = await recordAuditLog({
      userId: admin.id,
      action: 'IMPORT_OPERATOR_ROSTER_2026',
      entity: 'Schedule',
      metadata: { period, sourceTabs: Array.from(new Set(batchRows.map((row) => row.sourceTab))), standardUpserted, scenarioUpserted, rosterOnlyNames: Array.from(snapshots).sort() },
    }, tx);
    if (!audit) throw new Error('Gagal mencatat audit import roster.');
    return { standardUpserted, scenarioUpserted };
  }, { maxWait: 10000, timeout: 120000 });
  console.log('APPLIED', period, JSON.stringify(txResult));

  const [storedBatchSchedules, storedPlans, activeUserCount, roleCounts] = await Promise.all([
    batchSourceKeys.length ? prisma.schedule.count({ where: { importSourceKey: { in: batchSourceKeys } } }) : Promise.resolve(0),
    batchRows.some((row) => row.planKey !== 'STANDARD')
      ? prisma.operatorRosterPlanEntry.count({ where: { planKey: batchRows[0].planKey, date: { gte: `${batchRows[0].date.slice(0, 7)}-01`, lte: `${batchRows[0].date.slice(0, 7)}-31` } } })
      : Promise.resolve(0),
    prisma.user.count({ where: { role: 'OPERATOR', isActive: true } }),
    prisma.user.groupBy({ by: ['role'], _count: { _all: true } }),
  ]);
  console.log('VERIFIED', JSON.stringify({ period, storedBatchSchedules, storedPlanRows: storedPlans, expectedBatchRows: batchRows.length, activeUserCount, roleCounts }, null, 2));
  const expectedStored = batchRows.filter((row) => row.planKey === 'STANDARD').length;
  if (storedBatchSchedules < expectedStored) throw new Error(`Jumlah jadwal untuk ${period} tersimpan kurang dari sumber.`);
  if (batchRows.some((row) => row.planKey !== 'STANDARD') && storedPlans < batchRows.length) throw new Error(`Jumlah ${period} tersimpan kurang dari sumber.`);
  }
}

main().finally(() => prisma.$disconnect());
