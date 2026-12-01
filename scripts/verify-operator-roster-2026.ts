import { prisma } from '../src/lib/db/prisma';
import { getOperatorRosterPlanMonth, getRosterMonth } from '../src/server/services/rosterService';

async function main() {
  const [database, standardMonths, scenarioPlans, scenarioCodes, specialLabels, rosterOnlyNames, roles, january, september, ta, rafi] = await Promise.all([
    prisma.$queryRaw<{ db: string; schema: string }[]>`SELECT current_database() AS db, current_schema() AS schema`,
    prisma.schedule.groupBy({
      by: ['date'],
      where: { importSourceKey: { startsWith: 'OPERATOR_ROSTER_2026:' } },
      _count: { _all: true },
      orderBy: { date: 'asc' },
    }),
    prisma.operatorRosterPlanEntry.groupBy({ by: ['planKey'], _count: { _all: true } }),
    prisma.operatorRosterPlanEntry.groupBy({ by: ['planKey', 'shiftCode'], _count: { _all: true } }),
    prisma.schedule.groupBy({
      by: ['sourceShiftLabel'],
      where: { sourceShiftLabel: { not: null }, importSourceKey: { startsWith: 'OPERATOR_ROSTER_2026:' } },
      _count: { _all: true },
    }),
    prisma.schedule.findMany({
      where: { userId: null, importSourceKey: { startsWith: 'OPERATOR_ROSTER_2026:' } },
      select: { operatorNameSnapshot: true },
      distinct: ['operatorNameSnapshot'],
      orderBy: { operatorNameSnapshot: 'asc' },
    }),
    prisma.user.groupBy({ by: ['role'], _count: { _all: true } }),
    getRosterMonth({ year: 2026, month: 1, includeContacts: false, includeTodayStatus: false }),
    getRosterMonth({ year: 2026, month: 9, includeContacts: false, includeTodayStatus: false }),
    getOperatorRosterPlanMonth('TA2026', 2026, 3),
    getOperatorRosterPlanMonth('RAFI', 2026, 3),
  ]);

  const months = new Map<string, number>();
  for (const row of standardMonths) {
    const key = row.date.slice(0, 7);
    months.set(key, (months.get(key) ?? 0) + row._count._all);
  }
  const output = {
    database: database[0],
    standardByMonth: Object.fromEntries(months),
    standardTotal: standardMonths.reduce((sum, row) => sum + row._count._all, 0),
    taRows: scenarioPlans.find((plan) => plan.planKey === 'TA2026')?._count._all ?? 0,
    rafiRows: scenarioPlans.find((plan) => plan.planKey === 'RAFI')?._count._all ?? 0,
    taRafiSourceCodes: scenarioCodes,
    sourceLabelsPreserved: specialLabels,
    rosterOnlyNames: rosterOnlyNames.map((row) => row.operatorNameSnapshot),
    roleCounts: roles,
    renderedJanuaryOperators: january.operators.length,
    renderedSeptemberOperators: september.operators.length,
    renderedTaOperators: ta.operators.length,
    renderedRafiOperators: rafi.operators.length,
    januaryCustomCells: january.operators.flatMap((operator) => operator.days).filter((day) => day.sourceShiftLabel).map((day) => day.sourceShiftLabel),
  };
  console.log(JSON.stringify(output, null, 2));
  const total = output.standardTotal;
  if (total !== 4482 || output.taRows !== 180 || output.rafiRows !== 341) throw new Error('Jumlah data terverifikasi tidak cocok dengan sumber.');
  if (output.renderedTaOperators !== 15 || output.renderedRafiOperators !== 15) throw new Error('Roster TA/RAFI tidak tampil lengkap.');
}

main().finally(() => prisma.$disconnect());
