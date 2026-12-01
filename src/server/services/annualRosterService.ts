import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/server/services/auditService';

export type RosterTeam = 'A' | 'B' | 'C';
export interface AnnualRosterPreview {
  sourceYear: number; targetYear: 2027; sourceRows: number; targetScheduleCount: number;
  daysInYear: number; expectedRows: number;
  rotations: { team: RosterTeam; phaseOffset: number; dec31Shift: 'Pg' | 'Mlm' | 'Off'; jan1Shift: 'Pg' | 'Mlm' | 'Off'; sourcePeople: number }[];
  operators: { id: string; name: string; employeeId: string; position: string; currentTeam: string | null; assignedTeam: RosterTeam | null }[];
  missingPhaseTeams: RosterTeam[]; unassignedOperators: { id: string; name: string }[];
  monthEntries: { date: string; userId: string; name: string; team: RosterTeam | null; shift: 'Pg' | 'Mlm' | 'Off' | 'OFF'; status: 'WORK' | 'OFF'; rotationPeriod: string }[];
  month: number;
}
type RotationCode = 'P' | 'M' | 'O';
const TEAMS: RosterTeam[] = ['A', 'B', 'C'];
const SOURCE_YEAR = 2026;
const TARGET_YEAR = 2027;

function isTeam(value: string | null): value is RosterTeam { return value === 'A' || value === 'B' || value === 'C'; }
function getDaysInYear(year: number) { return (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000; }
function getDaysInMonth(year: number, month: number) { return new Date(Date.UTC(year, month, 0)).getUTCDate(); }
function dayOffset(date: string, year: number) { return Math.floor((Date.parse(date + 'T00:00:00Z') - Date.UTC(year, 0, 1)) / 86_400_000); }

function teamFromRow(row: { operatorTeamSnapshot: string | null; notes: string | null }): RosterTeam | null {
  const snapshot = row.operatorTeamSnapshot?.trim().toUpperCase() ?? '';
  if (isTeam(snapshot)) return snapshot;
  const noteTeam = row.notes?.split(' | ').map((part) => part.trim()).find((part) => /^Team\s+[ABC]$/i.test(part))?.slice(5).trim().toUpperCase() ?? '';
  return isTeam(noteTeam) ? noteTeam : null;
}
function rotationCode(raw: string): RotationCode | null {
  const value = raw.trim().toLocaleLowerCase('id');
  if (['pg', 'pagi', 'orf_pagi'].includes(value)) return 'P';
  if (['mlm', 'malam', 'orf_malam'].includes(value)) return 'M';
  if (['off', 'óff', 'libur', 'orf_off'].includes(value)) return 'O';
  return null;
}
function codeAt(dayIndex: number, phaseOffset: number): RotationCode {
  const cycleDay = ((dayIndex + phaseOffset) % 12 + 12) % 12;
  return cycleDay < 4 ? 'P' : cycleDay < 8 ? 'M' : 'O';
}
function displayCode(code: RotationCode): 'Pg' | 'Mlm' | 'Off' { return code === 'P' ? 'Pg' : code === 'M' ? 'Mlm' : 'Off'; }
function assignTeam(assignments: Record<string, RosterTeam | null> | undefined, id: string, currentTeam: string | null): RosterTeam | null {
  const assigned = assignments && Object.prototype.hasOwnProperty.call(assignments, id) ? assignments[id] : currentTeam;
  return isTeam(assigned) ? assigned : null;
}

async function loadRotationEvidence(sourceYear: number) {
  if (sourceYear !== SOURCE_YEAR) throw new Error('Sumber fase rotasi untuk generate 2027 harus jadwal 2026.');
  const rows = await prisma.schedule.findMany({
    where: { date: { gte: sourceYear + '-01-01', lt: (sourceYear + 1) + '-01-01' }, notes: { startsWith: 'Roster ORF' } },
    select: { date: true, operatorNameSnapshot: true, operatorTeamSnapshot: true, notes: true, sourceShiftLabel: true, shift: { select: { code: true } } },
    orderBy: [{ date: 'asc' }, { operatorNameSnapshot: 'asc' }],
  });
  const identities = new Map<string, { team: RosterTeam; name: string; candidates: Set<number> }>();
  const datesByTeam = new Map<RosterTeam, Set<string>>(TEAMS.map((team) => [team, new Set()]));
  const codesByDate = new Map<string, Set<RotationCode>>();
  for (const row of rows) {
    const team = teamFromRow(row);
    const name = row.operatorNameSnapshot?.trim();
    if (!team || !name) continue;
    const code = rotationCode(row.sourceShiftLabel || row.shift.code);
    if (!code) throw new Error('Kode shift pada ' + row.date + ' untuk ' + name + ' / Team ' + team + ' tidak termasuk Pg, Mlm, atau Off. Fase tidak dapat ditentukan.');
    const key = team + ':' + name;
    let identity = identities.get(key);
    if (!identity) {
      identity = { team, name, candidates: new Set(Array.from({ length: 12 }, (_, index) => index)) };
      identities.set(key, identity);
    }
    const index = dayOffset(row.date, sourceYear);
    for (const phase of Array.from(identity.candidates)) if (codeAt(index, phase) !== code) identity.candidates.delete(phase);
    datesByTeam.get(team)!.add(row.date);
    const dateKey = team + ':' + row.date;
    if (!codesByDate.has(dateKey)) codesByDate.set(dateKey, new Set());
    codesByDate.get(dateKey)!.add(code);
  }
  const phases = new Map<RosterTeam, { phaseOffset: number; sourcePeople: number }>();
  const missingPhaseTeams: RosterTeam[] = [];
  const sourceDays = getDaysInYear(sourceYear);
  for (const team of TEAMS) {
    const people = Array.from(identities.values()).filter((person) => person.team === team);
    const candidates = new Set(Array.from({ length: 12 }, (_, index) => index));
    for (const person of people) {
      if (person.candidates.size === 0) throw new Error('Pola 4/4/4 sumber tidak konsisten untuk ' + person.name + ' (Team ' + team + '). Periksa jadwal 2026 sebelum generate.');
      for (const candidate of Array.from(candidates)) if (!person.candidates.has(candidate)) candidates.delete(candidate);
    }
    const conflictingDate = Array.from(codesByDate.entries()).find(([key, codes]) => key.startsWith(team + ':') && codes.size > 1);
    if (conflictingDate) throw new Error('Team ' + team + ' memiliki lebih dari satu kode shift pada ' + conflictingDate[0].slice(2) + '. Fase tim tidak dapat dipastikan.');
    const seenDates = datesByTeam.get(team)!;
    if (seenDates.size !== sourceDays || !seenDates.has(sourceYear + '-12-31') || candidates.size !== 1 || people.length === 0) {
      missingPhaseTeams.push(team);
      continue;
    }
    phases.set(team, { phaseOffset: Array.from(candidates)[0], sourcePeople: people.length });
  }
  return { rows, phases, missingPhaseTeams };
}

export async function previewAnnualRoster(sourceYear = SOURCE_YEAR, targetYear = TARGET_YEAR, assignments?: Record<string, RosterTeam | null>, month = 1): Promise<AnnualRosterPreview> {
  if (sourceYear !== SOURCE_YEAR || targetYear !== TARGET_YEAR) throw new Error('Fitur ini membuat jadwal 2027 dari pola sumber tahun 2026.');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new Error('Bulan preview tidak valid.');
  const [evidence, operators, targetScheduleCount, location] = await Promise.all([
    loadRotationEvidence(sourceYear),
    prisma.user.findMany({ where: { role: 'OPERATOR', isActive: true }, select: { id: true, name: true, employeeId: true, position: true, team: true }, orderBy: [{ team: 'asc' }, { name: 'asc' }] }),
    prisma.schedule.count({ where: { date: { gte: targetYear + '-01-01', lt: (targetYear + 1) + '-01-01' } } }),
    prisma.location.findFirst({ where: { code: 'ORF-MKG' }, select: { id: true } }),
  ]);
  if (!location) throw new Error('Lokasi ORF-MKG tidak tersedia. Jadwal tidak dapat dibuat.');
  const selected = operators.map((operator) => ({ ...operator, assignedTeam: assignTeam(assignments, operator.id, operator.team) }));
  const unassignedOperators = selected.filter((operator) => !operator.assignedTeam).map(({ id, name }) => ({ id, name }));
  const daysInYear = getDaysInYear(targetYear);
  const yearStartOffset = (Date.UTC(targetYear, 0, 1) - Date.UTC(sourceYear, 0, 1)) / 86_400_000;
  const monthEntries: AnnualRosterPreview['monthEntries'] = [];
  for (let day = 1; day <= getDaysInMonth(targetYear, month); day++) {
    const date = targetYear + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
    const offset = yearStartOffset + day - 1;
    for (const operator of selected) {
      const team = operator.assignedTeam;
      if (!team) {
        monthEntries.push({ date, userId: operator.id, name: operator.name, team: null, shift: 'OFF', status: 'OFF', rotationPeriod: 'Tidak ditempatkan' });
        continue;
      }
      const rotation = evidence.phases.get(team);
      if (!rotation) continue;
      const absoluteCycleDay = offset + rotation.phaseOffset;
      const code = codeAt(offset, rotation.phaseOffset);
      monthEntries.push({
        date, userId: operator.id, name: operator.name, team, shift: displayCode(code), status: code === 'O' ? 'OFF' : 'WORK',
        rotationPeriod: 'Siklus ' + (Math.floor(absoluteCycleDay / 12) + 1) + ' · hari ke-' + (absoluteCycleDay % 12 + 1),
      });
    }
  }
  const rotations = TEAMS.flatMap((team) => {
    const rotation = evidence.phases.get(team);
    if (!rotation) return [];
    const sourceEndOffset = dayOffset(sourceYear + '-12-31', sourceYear);
    return [{
      team, phaseOffset: rotation.phaseOffset,
      dec31Shift: displayCode(codeAt(sourceEndOffset, rotation.phaseOffset)),
      jan1Shift: displayCode(codeAt(yearStartOffset, rotation.phaseOffset)),
      sourcePeople: rotation.sourcePeople,
    }];
  });
  const expectedRows = selected.length * daysInYear;
  return {
    sourceYear, targetYear: TARGET_YEAR, sourceRows: evidence.rows.length, targetScheduleCount, daysInYear, expectedRows,
    rotations, operators: selected.map(({ id, name, employeeId, position, team, assignedTeam }) => ({ id, name, employeeId, position, currentTeam: team, assignedTeam })),
    missingPhaseTeams: evidence.missingPhaseTeams, unassignedOperators, monthEntries, month,
  };
}

export async function generateAnnualRoster(assignments: Record<string, RosterTeam | null>, actorId: string) {
  const preview = await previewAnnualRoster(SOURCE_YEAR, TARGET_YEAR, assignments, 1);
  if (preview.missingPhaseTeams.length) throw new Error('Fase rotasi 2026 tidak dapat dipastikan untuk Team ' + preview.missingPhaseTeams.join(', ') + '. Tidak ada jadwal yang disimpan.');
  if (preview.targetScheduleCount > 0) throw new Error('Tahun 2027 sudah memiliki ' + preview.targetScheduleCount + ' jadwal. Tidak ada data yang ditimpa.');
  if (!preview.operators.length || preview.expectedRows !== preview.operators.length * preview.daysInYear) throw new Error('Jumlah jadwal tidak lengkap. Generate dibatalkan.');

  const [activeUsers, shifts, location] = await Promise.all([
    prisma.user.findMany({ where: { role: 'OPERATOR', isActive: true }, select: { id: true, name: true, employeeId: true, position: true, team: true } }),
    prisma.shift.findMany({ where: { code: { in: ['ORF_PAGI', 'ORF_MALAM', 'ORF_OFF'] }, isActive: true }, select: { id: true, code: true } }),
    prisma.location.findFirst({ where: { code: 'ORF-MKG' }, select: { id: true } }),
  ]);
  const phaseByTeam = new Map(preview.rotations.map((rotation) => [rotation.team, rotation.phaseOffset]));
  const shiftIds = new Map(shifts.map((shift) => [shift.code, shift.id]));
  if (!location || ['ORF_PAGI', 'ORF_MALAM', 'ORF_OFF'].some((code) => !shiftIds.has(code))) throw new Error('Lokasi atau shift wajib belum tersedia.');
  const otherShift = await prisma.shift.findFirst({ where: { code: 'ORF_OTHER' }, select: { id: true } });
  if (!otherShift) throw new Error('Shift untuk operator tanpa penempatan belum tersedia.');
  const teams = new Map(activeUsers.map((user) => [user.id, assignTeam(assignments, user.id, user.team)]));
  const entries: Prisma.ScheduleCreateManyInput[] = [];
  const yearStartOffset = (Date.UTC(TARGET_YEAR, 0, 1) - Date.UTC(SOURCE_YEAR, 0, 1)) / 86_400_000;
  for (let day = 0; day < preview.daysInYear; day++) {
    const date = new Date(Date.UTC(TARGET_YEAR, 0, day + 1)).toISOString().slice(0, 10);
    const offset = yearStartOffset + day;
    for (const user of activeUsers) {
      const team = teams.get(user.id);
      if (!team) {
        entries.push({
          userId: user.id, date, shiftId: otherShift.id, locationId: location.id, status: 'OFF',
          notes: 'Roster ORF | NO_TEAM | OFF', operatorNameSnapshot: user.name,
          operatorEmployeeIdSnapshot: user.employeeId, operatorTeamSnapshot: null,
          operatorPositionSnapshot: user.position, sourceShiftLabel: 'OFF',
          importSourceKey: 'ORF_ANNUAL_2027:' + user.id + ':' + date,
        });
        continue;
      }
      const phase = phaseByTeam.get(team);
      if (phase === undefined) throw new Error('Fase Team ' + team + ' tidak ditemukan.');
      const code = codeAt(offset, phase);
      const shiftCode = code === 'P' ? 'ORF_PAGI' : code === 'M' ? 'ORF_MALAM' : 'ORF_OFF';
      entries.push({
        userId: user.id, date, shiftId: shiftIds.get(shiftCode)!, locationId: location.id,
        status: code === 'O' ? 'OFF' : 'WORK', notes: 'Roster ORF | Team ' + team + ' | ' + user.position,
        operatorNameSnapshot: user.name, operatorEmployeeIdSnapshot: user.employeeId,
        operatorTeamSnapshot: team, operatorPositionSnapshot: user.position, sourceShiftLabel: displayCode(code),
        importSourceKey: 'ORF_ANNUAL_2027:' + user.id + ':' + date,
      });
    }
  }
  if (entries.length !== preview.expectedRows || new Set(entries.map((entry) => entry.userId + ':' + entry.date)).size !== entries.length) throw new Error('Validasi jumlah atau duplikasi jadwal gagal. Tidak ada jadwal yang disimpan.');

  await prisma.$transaction(async (tx) => {
    const targetCount = await tx.schedule.count({ where: { date: { gte: '2027-01-01', lt: '2028-01-01' } } });
    if (targetCount) throw new Error('Tahun 2027 sudah berisi jadwal. Tidak ada data yang ditimpa.');
    const currentUsers = await tx.user.findMany({ where: { id: { in: activeUsers.map((user) => user.id) }, role: 'OPERATOR', isActive: true }, select: { id: true } });
    if (currentUsers.length !== activeUsers.length) throw new Error('Daftar Operator aktif berubah setelah preview. Muat ulang sebelum menyimpan.');
    for (let index = 0; index < entries.length; index += 400) await tx.schedule.createMany({ data: entries.slice(index, index + 400) });
    const audit = await recordAuditLog({
      userId: actorId, action: 'GENERATE_OPERATOR_ROSTER_2027', entity: 'Schedule', entityId: '2027',
      metadata: { sourceYear: SOURCE_YEAR, targetYear: TARGET_YEAR, created: entries.length, cycle: '4 Pg / 4 Mlm / 4 Off', phaseByTeam: Object.fromEntries(phaseByTeam), operatorCount: activeUsers.length },
    }, tx);
    if (!audit) throw new Error('Gagal mencatat audit generate; seluruh jadwal dibatalkan.');
  }, { maxWait: 10000, timeout: 60000 });
  return { created: entries.length, targetYear: TARGET_YEAR };
}
