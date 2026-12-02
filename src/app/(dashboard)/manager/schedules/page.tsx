import React from 'react';
import { requireRole } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { getManagerSchedules } from '@/server/services/scheduleService';
import { formatJakartaDate } from '@/lib/time';
import { getIndonesianHolidayCalendar } from '@/server/services/indonesianHolidayService';
import { ScheduleManagerClient } from './ScheduleManagerClient';
import { SchedulePageTools } from './SchedulePageTools';
import { PageHeader } from '@/components/ui/PageHeader';
import { getRosterMonth, getOperatorRosterPlanMonth } from '@/server/services/rosterService';
import { JadwalOperatorClient } from '../jadwal-operator/JadwalOperatorClient';
import { AnnualRosterGeneratorButton } from '../jadwal-operator/AnnualRosterGeneratorButton';
import { OperatorRosterImportButton } from '../jadwal-operator/OperatorRosterImportButton';

const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

function currentJakartaPeriod(today: string) {
  const [year, month] = today.split('-').map(Number);
  return { year, month };
}

interface PageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function ManagerSchedulesPage({ searchParams }: PageProps) {
  const session = await requireRole(['MANAGER', 'ADMIN']);
  const canEditSchedules = session.role === 'ADMIN';
  const today = formatJakartaDate();
  const currentPeriod = currentJakartaPeriod(today);
  const params = await searchParams;
  const yearParam = typeof params.year === 'string' ? Number(params.year) : NaN;
  const monthParam = typeof params.month === 'string' ? Number(params.month) : NaN;
  const year = Number.isFinite(yearParam) ? Math.min(2100, Math.max(2020, yearParam)) : currentPeriod.year;
  const month = Number.isFinite(monthParam) ? Math.min(12, Math.max(1, monthParam)) : currentPeriod.month;
  const rosterPlan = typeof params.plan === 'string' && ['TA2026', 'RAFI'].includes(params.plan) ? params.plan as 'TA2026' | 'RAFI' : 'STANDARD';

  const [schedules, shifts, operators, locations, holidayCalendar, roster] = await Promise.all([
    getManagerSchedules({}),
    prisma.shift.findMany({ where: { isActive: true }, orderBy: { startTime: 'asc' } }),
    prisma.user.findMany({ where: { role: 'OPERATOR', isActive: true }, orderBy: { name: 'asc' } }),
    prisma.location.findMany(),
    getIndonesianHolidayCalendar(currentPeriod.year),
    rosterPlan === 'STANDARD'
      ? getRosterMonth({ year, month, includeContacts: true, includeTodayStatus: true })
      : getOperatorRosterPlanMonth(rosterPlan, year, month),
  ]);

  return (
    <div className="space-y-6 dashboard-enter">
      <PageHeader
        eyebrow="SHIFT PLANNING & DISPATCH"
        title="Jadwal Kerja"
        description="Kelola jadwal operasional dan roster bulanan seluruh operator ORF Muara Karang."
        action={canEditSchedules ? (
          <div className="flex flex-wrap items-center gap-2">
            <SchedulePageTools
              operators={operators.map((o) => ({ id: o.id, label: o.name }))}
              shifts={shifts.map((s) => ({ id: s.id, label: `${s.name} (${s.startTime} - ${s.endTime})` }))}
              locations={locations.map((l) => ({ id: l.id, label: l.name }))}
            />
            <AnnualRosterGeneratorButton />
            <OperatorRosterImportButton />
          </div>
        ) : undefined}
      />

      <JadwalOperatorClient data={roster} monthNames={MONTH_NAMES} showContacts rosterPlan={rosterPlan} />

      <ScheduleManagerClient
        initialSchedules={schedules}
        shifts={shifts}
        operators={operators}
        locations={locations}
        today={today}
        canEdit={canEditSchedules}
        holidayNames={holidayCalendar.holidays}
        holidayCalendarError={holidayCalendar.error}
      />
    </div>
  );
}
