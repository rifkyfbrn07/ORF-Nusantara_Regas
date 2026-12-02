import { prisma } from '@/lib/db/prisma';
import { AttendanceStatus, ScheduleStatus } from '@prisma/client';
import { formatJakartaDate, isRedDate } from '@/lib/time';
import { getOperatorWorkStatus } from './workStatusService';
import { getIndonesianHolidayCalendar } from './indonesianHolidayService';

/**
 * ============================================================================
 * ROSTER SERVICE — Jadwal Operator ORF Muara Karang
 * ============================================================================
 * View khusus DI ATAS model Schedule/Shift/User existing (tanpa model duplikat).
 * Shift roster reusable: ORF_PAGI (07:00-19:00), ORF_MALAM (19:00-07:00,
 * overnight), ORF_OFF (Libur). Status work-status memakai centralized engine
 * `getOperatorWorkStatus` (HADIR / BELUM ABSEN / TERLAMBAT / CUTI / SAKIT /
 * IZIN / OFF / ABSENT) — tidak ada logic status kedua.
 *
 * PRIVACY: contact person (phone) hanya di-serialize jika caller berperan
 * MANAGER/ADMIN (diatur oleh halaman server-side, bukan client).
 * ============================================================================
 */

export const ORF_SHIFT_CODES = ['ORF_PAGI', 'ORF_MALAM', 'ORF_OFF'] as const;
const ORF_ROSTER_DISPLAY_CODES = [...ORF_SHIFT_CODES, 'ORF_OTHER'] as const;

export type RosterShiftKey = 'PAGI' | 'MALAM' | 'OFF';

export interface RosterDayCell {
  date: string; // "YYYY-MM-DD"
  day: number;
  weekday: string; // Sen, Sel, Rab, ...
  shiftKey: RosterShiftKey | null; // null jika bukan shift roster ORF
  shiftCode: string | null;
  shiftName: string | null;
  sourceShiftLabel: string | null;
  startTime: string | null;
  endTime: string | null;
  status: ScheduleStatus;
  notes: string | null;
  isHoliday: boolean;
  holidayName: string | null;
  isToday: boolean;
}

export interface RosterOperatorRow {
  id: string;
  name: string;
  employeeId: string;
  position: string;
  /** Hanya terisi untuk MANAGER/ADMIN (lihat catatan privacy di atas). */
  phone: string | null;
  team: string | null; // A | B | C from the canonical User.team field
  isTeamLead: boolean;
  positionSuffix: string | null; // Supervisor/Lead Operator | DCS | Field
  hsseMarshall: boolean; // tanda `*` pada dokumen
  todayStatus: {
    status: AttendanceStatus;
    statusLabel: string;
  } | null;
  days: RosterDayCell[];
  counts: { pagi: number; malam: number; off: number };
}

export interface RosterDayCoverage {
  date: string;
  day: number;
  weekday: string;
  pagi: number;
  malam: number;
  off: number;
  isHoliday: boolean;
  holidayName: string | null;
  isToday: boolean;
}

export interface RosterMonthData {
  year: number;
  month: number;
  monthLabel: string;
  daysInMonth: number;
  availableMonths: { year: number; month: number }[];
  operators: RosterOperatorRow[];
  coverage: RosterDayCoverage[];
  todaySummary: {
    date: string;
    hadir: number;
    terlambat: number;
    belumAbsen: number;
    absent: number;
    cuti: number;
    sakit: number;
    izin: number;
    off: number;
  } | null;
  shiftRequirements: {
    key: RosterShiftKey;
    label: string;
    startTime: string;
    endTime: string;
    requiredCount: number;
  }[];
  nationalHolidays: Record<string, string>;
  holidayCalendarError: string | null;
}

const WEEKDAYS_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

/**
 * Penanda tanggal merah (isHoliday = isRedDate) memakai helper terpusat di
 * `@/lib/time` — Sabtu, Minggu, dan hari libur nasional.
 * HANYA INDIKATOR TANGGAL: tidak mengubah ON/OFF/shift operator.
 */
function weekdayOf(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return WEEKDAYS_ID[d.getUTCDay()];
}

function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}

/** Parse notes roster terstruktur: "Roster ORF | Team A | DCS | HSSE Marshall" */
function parseRosterNotes(notes: string | null): {
  isRoster: boolean;
  team: string | null;
  unassigned: boolean;
  positionSuffix: string | null;
  hsseMarshall: boolean;
} {
  if (!notes) return { isRoster: false, team: null, unassigned: false, positionSuffix: null, hsseMarshall: false };
  const segments = notes.split(' | ').map((s) => s.trim());
  if (segments[0] !== 'Roster ORF') {
    return { isRoster: false, team: null, unassigned: false, positionSuffix: null, hsseMarshall: false };
  }
  let team: string | null = null;
  let unassigned = false;
  let positionSuffix: string | null = null;
  let hsseMarshall = false;
  for (const seg of segments.slice(1)) {
    if (seg === 'NO_TEAM') unassigned = true;
    else if (/^Team .+$/.test(seg)) team = seg.slice(5).trim();
    else if (seg === 'HSSE Marshall') hsseMarshall = true;
    else if (seg) positionSuffix = seg;
  }
  return { isRoster: true, team, unassigned, positionSuffix, hsseMarshall };
}

function shiftKeyOf(code: string): RosterShiftKey | null {
  if (code === 'ORF_PAGI') return 'PAGI';
  if (code === 'ORF_MALAM') return 'MALAM';
  if (code === 'ORF_OFF') return 'OFF';
  return null;
}

/**
 * Mengambil roster bulanan operator ORF.
 * - `onlyUserId`: mode "jadwal saya" — operator hanya melihat dirinya sendiri.
 * - `operatorFilter` / `shiftFilter`: filter tampilan untuk MANAGER/ADMIN.
 * - `includeUnscheduledOperators`: roster penuh — sertakan seluruh operator aktif
 *   yang BELUM memiliki jadwal pada bulan tsb (agar operator "belum dijadwalkan"
 *   tetap tampil). Default `false` = perilaku existing (hanya operator ber-roster).
 * - `includeContacts`: hanya true untuk MANAGER/ADMIN (keputusan server-side).
 */
export async function getRosterMonth(options: {
  year: number;
  month: number;
  onlyUserId?: string;
  operatorFilter?: string; // userId
  shiftFilter?: RosterShiftKey | 'ALL';
  includeUnscheduledOperators?: boolean;
  includeContacts: boolean;
  includeTodayStatus: boolean;
}): Promise<RosterMonthData> {
  const { year, month } = options;
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthStart = `${year}-${pad2(month)}-01`;
  const monthEnd = `${year}-${pad2(month)}-${pad2(daysInMonth)}`;
  const today = formatJakartaDate();

  // Validasi bulan agar tidak out-of-range
  if (month < 1 || month > 12) throw new Error('Bulan tidak valid.');
  const holidayCalendar = await getIndonesianHolidayCalendar(year);
  const holidayNames = holidayCalendar.holidays;
  const teamLeadUserIds = new Set(
    (await prisma.teamConfig.findMany({ select: { teamLeadId: true } }))
      .flatMap((config) => config.teamLeadId ? [config.teamLeadId] : [])
  );

  const dateWhere: { gte: string; lte: string } = { gte: monthStart, lte: monthEnd };
  if (options.onlyUserId) {
    // Mode mandiri: hanya jadwal milik user dari session (server-enforced).
    const own = await prisma.schedule.findMany({
      where: { userId: options.onlyUserId, date: dateWhere },
      include: {
        shift: true,
        user: { select: { id: true, name: true, employeeId: true, position: true, phone: true, team: true } },
      },
      orderBy: { date: 'asc' },
    });

    const owner = own[0]?.user;
    const row = await buildOperatorRow({
      user: owner
        ? owner
        : (await prisma.user.findUnique({
            where: { id: options.onlyUserId },
            select: { id: true, name: true, employeeId: true, position: true, phone: true, team: true },
          }))!,
      schedules: own,
      daysInMonth,
      year,
      month,
      today,
      includeTodayStatus: options.includeTodayStatus,
      includeContacts: options.includeContacts,
      holidayNames,
      teamLeadUserIds,
    });

    return {
      year,
      month,
      monthLabel: `${MONTH_NAMES_ID[month - 1]} ${year}`,
      daysInMonth,
      availableMonths: await getAvailableRosterMonths(),
      operators: row ? [row] : [],
      coverage: [],
      todaySummary: null,
      shiftRequirements: [],
      nationalHolidays: holidayNames,
      holidayCalendarError: holidayCalendar.error,
    };
  }

  // Mode roster penuh (MANAGER/ADMIN): operator roster = user yang memiliki
  // jadwal dengan shift roster ORF pada bulan terkait.
  const schedules = await prisma.schedule.findMany({
    where: {
      date: dateWhere,
      shift: { code: { in: [...ORF_ROSTER_DISPLAY_CODES] } },
      OR: [{ user: { isActive: true } }, { userId: null }, { operatorNameSnapshot: { not: null } }],
    },
    include: {
      shift: true,
      user: { select: { id: true, name: true, employeeId: true, position: true, phone: true, team: true } },
    },
    orderBy: [{ date: 'asc' }],
  });

  // Distinct operator (urut employeeId = urut dokumen)
  const userMap = new Map<string, NonNullable<(typeof schedules)[number]['user']>>();
  const snapshotMap = new Map<string, { id: string; name: string; employeeId: string; position: string; phone: null; team: string | null }>();
  for (const s of schedules) {
    if (s.user) userMap.set(s.user.id, s.user);
    else if (s.operatorNameSnapshot) {
      const key = s.operatorNameSnapshot.trim().toLocaleLowerCase('id');
      if (!snapshotMap.has(key)) snapshotMap.set(key, {
        id: `snapshot:${key}`,
        name: s.operatorNameSnapshot,
        employeeId: s.operatorEmployeeIdSnapshot ?? `ROSTER-${snapshotMap.size + 1}`,
        position: s.operatorPositionSnapshot ?? '',
        phone: null,
        team: s.operatorTeamSnapshot,
      });
    }
  }

  // Roster penuh (opsional): sertakan SELURUH operator aktif — termasuk yang
  // belum memiliki jadwal pada bulan terkait, agar tidak hilang dari roster
  // (status "belum dijadwalkan"). Opsi ini hanya dipakai halaman Roster.
  if (options.includeUnscheduledOperators) {
    const allActiveOperators = await prisma.user.findMany({
      where: { role: 'OPERATOR', isActive: true },
      select: { id: true, name: true, employeeId: true, position: true, phone: true, team: true },
    });
    for (const u of allActiveOperators) {
      if (!userMap.has(u.id)) userMap.set(u.id, u);
    }
  }

  const operators = Array.from(userMap.values()).sort((a, b) =>
    (a.team ?? 'Z').localeCompare(b.team ?? 'Z') || a.employeeId.localeCompare(b.employeeId)
  );

  const allRosterPeople = [...operators, ...Array.from(snapshotMap.values())].sort((a, b) =>
    (a.team ?? 'Z').localeCompare(b.team ?? 'Z') || a.employeeId.localeCompare(b.employeeId)
  );
  const filteredOperators = options.operatorFilter
    ? allRosterPeople.filter((op) => op.id === options.operatorFilter)
    : allRosterPeople;

  const rows = (
    await Promise.all(
      filteredOperators.map((op) =>
        buildOperatorRow({
          user: op,
          schedules: schedules.filter((s) => (s.user?.id ?? (s.operatorNameSnapshot ? `snapshot:${s.operatorNameSnapshot.trim().toLocaleLowerCase('id')}` : null)) === op.id),
          daysInMonth,
          year,
          month,
          today,
          includeTodayStatus: options.includeTodayStatus,
          includeContacts: options.includeContacts,
          shiftFilter: options.shiftFilter,
          holidayNames,
          teamLeadUserIds,
        })
      )
    )
  ).filter((r): r is RosterOperatorRow => r !== null)
    .sort((a, b) => (a.team ?? 'Z').localeCompare(b.team ?? 'Z') || a.employeeId.localeCompare(b.employeeId) || a.name.localeCompare(b.name));

  // Coverage harian (hitungan jadwal per shift) — sebelum filter shift agar
  // coverage tetap menggambarkan roster penuh.
  const coverage: RosterDayCoverage[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${year}-${pad2(month)}-${pad2(d)}`;
    coverage.push({
      date,
      day: d,
      weekday: weekdayOf(date),
      pagi: schedules.filter((s) => s.date === date && shiftKeyOf(s.shift.code) === 'PAGI').length,
      malam: schedules.filter((s) => s.date === date && shiftKeyOf(s.shift.code) === 'MALAM').length,
      off: schedules.filter((s) => s.date === date && shiftKeyOf(s.shift.code) === 'OFF').length,
      isHoliday: isRedDate(date, holidayNames),
      holidayName: holidayNames[date] ?? null,
      isToday: date === today,
    });
  }

  // Ringkasan status hari ini (centralized work-status engine)
  let todaySummary: RosterMonthData['todaySummary'] = null;
  if (options.includeTodayStatus && today >= monthStart && today <= monthEnd) {
    const summary = {
      date: today,
      hadir: 0,
      terlambat: 0,
      belumAbsen: 0,
      absent: 0,
      cuti: 0,
      sakit: 0,
      izin: 0,
      off: 0,
    };
    for (const op of filteredOperators.filter((person) => !person.id.startsWith('snapshot:'))) {
      const ws = await getOperatorWorkStatus(op.id, today);
      switch (ws.status) {
        case AttendanceStatus.HADIR:
          summary.hadir += 1;
          break;
        case AttendanceStatus.TERLAMBAT:
          summary.terlambat += 1;
          break;
        case AttendanceStatus.BELUM_ABSEN:
          summary.belumAbsen += 1;
          break;
        case AttendanceStatus.ABSENT:
          summary.absent += 1;
          break;
        case AttendanceStatus.CUTI:
          summary.cuti += 1;
          break;
        case AttendanceStatus.SAKIT:
          summary.sakit += 1;
          break;
        case AttendanceStatus.IZIN:
          summary.izin += 1;
          break;
        case AttendanceStatus.OFF:
          summary.off += 1;
          break;
      }
    }
    todaySummary = summary;
  }

  const shifts = await prisma.shift.findMany({
    where: { code: { in: [...ORF_SHIFT_CODES] }, isActive: true },
    orderBy: { startTime: 'asc' },
  });
  const shiftRequirements = shifts.map((s) => ({
    key: shiftKeyOf(s.code) as RosterShiftKey,
    label: s.name,
    startTime: s.startTime,
    endTime: s.endTime,
    requiredCount: s.requiredCount,
  }));

  return {
    year,
    month,
    monthLabel: `${MONTH_NAMES_ID[month - 1]} ${year}`,
    daysInMonth,
    availableMonths: await getAvailableRosterMonths(),
    operators: rows,
    coverage,
    todaySummary,
    shiftRequirements,
    nationalHolidays: holidayNames,
    holidayCalendarError: holidayCalendar.error,
  };
}

/**
 * Bulan-bulan yang memiliki data roster (shift ORF) — untuk dropdown pemilih
 * bulan. Idempotent terhadap data existing.
 */
export async function getAvailableRosterMonths(): Promise<{ year: number; month: number }[]> {
  const schedules = await prisma.schedule.findMany({
    where: { shift: { code: { in: [...ORF_ROSTER_DISPLAY_CODES] } } },
    select: { date: true },
    distinct: ['date'],
  });
  const set = new Set<string>();
  for (const s of schedules) {
    const [y, m] = s.date.split('-');
    set.add(`${y}-${m}`);
  }
  return Array.from(set)
    .map((key) => ({ year: Number(key.split('-')[0]), month: Number(key.split('-')[1]) }))
    .sort((a, b) => a.year - b.year || a.month - b.month);
}

/** Read-only roster view for overlapping TA / RAFI plans kept outside live shifts. */
export async function getOperatorRosterPlanMonth(planKey: 'TA2026' | 'RAFI', year: number, month: number): Promise<RosterMonthData> {
  if (month < 1 || month > 12) throw new Error('Bulan tidak valid.');
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthStart = `${year}-${pad2(month)}-01`;
  const monthEnd = `${year}-${pad2(month)}-${pad2(daysInMonth)}`;
  const [entries, allDates, holidayCalendar] = await Promise.all([
    prisma.operatorRosterPlanEntry.findMany({
      where: { planKey, date: { gte: monthStart, lte: monthEnd } },
      orderBy: [{ team: 'asc' }, { sourceRow: 'asc' }, { date: 'asc' }],
    }),
    prisma.operatorRosterPlanEntry.findMany({ where: { planKey }, select: { date: true }, distinct: ['date'] }),
    getIndonesianHolidayCalendar(year),
  ]);
  const holidayNames = holidayCalendar.holidays;
  const availableMonths = Array.from(new Set(allDates.map(({ date }) => date.slice(0, 7))))
    .map((key) => ({ year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) }))
    .sort((a, b) => a.year - b.year || a.month - b.month);
  const grouped = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = `${entry.sourceTab}:${entry.sourceRow}`;
    grouped.set(key, [...(grouped.get(key) ?? []), entry]);
  }
  const operators: RosterOperatorRow[] = Array.from(grouped.entries()).map(([key, rows]) => {
    const first = rows[0];
    const rowByDate = new Map(rows.map((item) => [item.date, item]));
    const counts = { pagi: 0, malam: 0, off: 0 };
    const days = Array.from({ length: daysInMonth }, (_, index): RosterDayCell => {
      const day = index + 1;
      const date = `${year}-${pad2(month)}-${pad2(day)}`;
      const record = rowByDate.get(date);
      const code = record?.shiftCode ?? null;
      const normalized = code?.trim().toLocaleLowerCase('id') ?? '';
      const shiftKey: RosterShiftKey | null = /^(pg|pagi)(\s*\/.*)?$/.test(normalized)
        ? 'PAGI'
        : /^(mlm|malam)$/.test(normalized)
          ? 'MALAM'
          : /^(off|óff|libur)$/.test(normalized)
            ? 'OFF'
            : null;
      if (shiftKey === 'PAGI') counts.pagi++;
      if (shiftKey === 'MALAM') counts.malam++;
      if (shiftKey === 'OFF') counts.off++;
      const isDefaultCode = code === 'Pg' || code === 'Mlm' || code === 'Off';
      return {
        date, day, weekday: weekdayOf(date), shiftKey,
        shiftCode: code ? (shiftKey ? `ORF_${shiftKey}` : 'ORF_OTHER') : null,
        shiftName: code,
        sourceShiftLabel: code && !isDefaultCode ? code : null,
        startTime: shiftKey === 'PAGI' ? '07:00' : shiftKey === 'MALAM' ? '19:00' : null,
        endTime: shiftKey === 'PAGI' ? '19:00' : shiftKey === 'MALAM' ? '07:00' : null,
        status: shiftKey === 'OFF' ? ScheduleStatus.OFF : ScheduleStatus.WORK,
        notes: null,
        isHoliday: Boolean(holidayNames[date]),
        holidayName: holidayNames[date] ?? null,
        isToday: date === formatJakartaDate(),
      };
    });
    return {
      id: `${planKey}:${key}`,
      name: first.operatorName,
      employeeId: '',
      position: first.position ?? '',
      phone: null,
      team: first.team,
      isTeamLead: /lead operator/i.test(first.position ?? ''),
      positionSuffix: first.position,
      hsseMarshall: first.operatorName.includes('*'),
      todayStatus: null,
      days,
      counts,
    };
  });
  const coverage = Array.from({ length: daysInMonth }, (_, index): RosterDayCoverage => {
    const day = index + 1;
    const date = `${year}-${pad2(month)}-${pad2(day)}`;
    return {
      date, day, weekday: weekdayOf(date),
      pagi: operators.filter((op) => op.days[index].shiftKey === 'PAGI').length,
      malam: operators.filter((op) => op.days[index].shiftKey === 'MALAM').length,
      off: operators.filter((op) => op.days[index].shiftKey === 'OFF').length,
      isHoliday: Boolean(holidayNames[date]), holidayName: holidayNames[date] ?? null,
      isToday: date === formatJakartaDate(),
    };
  });
  return {
    year, month, monthLabel: `${MONTH_NAMES_ID[month - 1]} ${year}`, daysInMonth,
    availableMonths, operators, coverage, todaySummary: null, shiftRequirements: [],
    nationalHolidays: holidayNames, holidayCalendarError: holidayCalendar.error,
  };
}

interface BuildRowParams {
  user: { id: string; name: string; employeeId: string; position: string; phone: string | null; team: string | null };
  schedules: {
    date: string;
    status: ScheduleStatus;
    notes: string | null;
    shift: { code: string; name: string; startTime: string; endTime: string };
    sourceShiftLabel: string | null;
  }[];
  daysInMonth: number;
  year: number;
  month: number;
  today: string;
  includeTodayStatus: boolean;
  includeContacts: boolean;
  shiftFilter?: RosterShiftKey | 'ALL';
  holidayNames: Record<string, string>;
  teamLeadUserIds: Set<string>;
}

async function buildOperatorRow(params: BuildRowParams): Promise<RosterOperatorRow | null> {
  const { user, schedules, daysInMonth, year, month, today, holidayNames } = params;

  // Metadata non-identitas roster tetap dibaca dari notes jadwal.
  const meta = schedules
    .map((s) => parseRosterNotes(s.notes))
    .find((m) => m.isRoster) || { isRoster: false, team: null, unassigned: false, positionSuffix: null, hsseMarshall: false };
  const rosterTeam = meta.unassigned ? null : meta.team || user.team?.trim() || null;
  const displayName = year === 2026 && month === 12 && rosterTeam === 'C' && user.name.trim() === 'Erwin'
    ? 'Erwin (DCS)'
    : user.name;

  const scheduleByDate = new Map(schedules.map((s) => [s.date, s]));
  const counts = { pagi: 0, malam: 0, off: 0 };
  const days: RosterDayCell[] = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${year}-${pad2(month)}-${pad2(d)}`;
    const s = scheduleByDate.get(date);
    const key = s ? shiftKeyOf(s.shift.code) : null;
    if (key === 'PAGI') counts.pagi += 1;
    if (key === 'MALAM') counts.malam += 1;
    if (key === 'OFF') counts.off += 1;

    // Filter shift (hanya berlaku untuk view manajerial)
    if (params.shiftFilter && params.shiftFilter !== 'ALL' && key !== params.shiftFilter) {
      days.push({
        date,
        day: d,
        weekday: weekdayOf(date),
        shiftKey: null,
        shiftCode: s?.shift.code ?? null,
        shiftName: s?.sourceShiftLabel ?? s?.shift.name ?? null,
        sourceShiftLabel: null,
        startTime: s?.shift.startTime ?? null,
        endTime: s?.shift.endTime ?? null,
        status: s?.status ?? ScheduleStatus.OFF,
        notes: s?.notes ?? null,
        isHoliday: isRedDate(date, holidayNames),
        holidayName: holidayNames[date] ?? null,
        isToday: date === today,
      });
      continue;
    }

    days.push({
      date,
      day: d,
      weekday: weekdayOf(date),
      shiftKey: key,
      shiftCode: s?.shift.code ?? null,
      shiftName: s?.sourceShiftLabel ?? s?.shift.name ?? null,
      sourceShiftLabel: s?.sourceShiftLabel ?? null,
      startTime: s?.shift.startTime ?? null,
      endTime: s?.shift.endTime ?? null,
      status: s?.status ?? ScheduleStatus.OFF,
      notes: s?.notes ?? null,
      isHoliday: isRedDate(date, holidayNames),
      holidayName: holidayNames[date] ?? null,
      isToday: date === today,
    });
  }

  let todayStatus: RosterOperatorRow['todayStatus'] = null;
  if (params.includeTodayStatus && !user.id.startsWith('snapshot:')) {
    const ws = await getOperatorWorkStatus(user.id, today);
    todayStatus = { status: ws.status, statusLabel: ws.statusLabel };
  }

  return {
    id: user.id,
    name: displayName,
    employeeId: user.employeeId,
    position: user.position,
    // PRIVACY: contact person hanya di-serialize untuk MANAGER/ADMIN
    // (keputusan otorisasi dibuat server-side oleh halaman pemanggil).
    phone: params.includeContacts ? user.phone : null,
    team: rosterTeam,
    isTeamLead: params.teamLeadUserIds.has(user.id),
    positionSuffix: displayName === 'Erwin (DCS)' ? 'DCS' : meta.positionSuffix,
    hsseMarshall: meta.hsseMarshall,
    todayStatus,
    days,
    counts,
  };
}
