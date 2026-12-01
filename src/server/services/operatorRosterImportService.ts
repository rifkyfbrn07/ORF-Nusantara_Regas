import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';

export interface StandardRosterScheduleWrite {
  userId: string | null;
  shiftId: string;
  locationId: string;
  date: string;
  status: 'WORK' | 'OFF';
  notes: string;
  operatorNameSnapshot: string;
  operatorEmployeeIdSnapshot: string | null;
  operatorTeamSnapshot: string | null;
  operatorPositionSnapshot: string | null;
  importSourceKey: string;
  sourceShiftLabel: string | null;
}

const BATCH_SIZE = 450;

async function upsertChunk(tx: Prisma.TransactionClient, rows: StandardRosterScheduleWrite[], snapshots: boolean) {
  if (rows.length === 0) return;
  const tuples = rows.map((row) => Prisma.sql`(
    ${`roster_${randomUUID()}`}, ${row.userId}, ${row.shiftId}, ${row.locationId}, ${row.date},
    ${row.status}::"ScheduleStatus", ${row.notes}, ${row.operatorNameSnapshot},
    ${row.operatorEmployeeIdSnapshot}, ${row.operatorTeamSnapshot}, ${row.operatorPositionSnapshot},
    ${row.importSourceKey}, ${row.sourceShiftLabel}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  )`);
  if (snapshots) {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "Schedule" (
        "id", "userId", "shiftId", "locationId", "date", "status", "notes",
        "operatorNameSnapshot", "operatorEmployeeIdSnapshot", "operatorTeamSnapshot",
        "operatorPositionSnapshot", "importSourceKey", "sourceShiftLabel", "createdAt", "updatedAt"
      ) VALUES ${Prisma.join(tuples)}
      ON CONFLICT ("importSourceKey") DO UPDATE SET
        "shiftId" = EXCLUDED."shiftId", "locationId" = EXCLUDED."locationId",
        "status" = EXCLUDED."status", "notes" = EXCLUDED."notes",
        "operatorNameSnapshot" = EXCLUDED."operatorNameSnapshot",
        "operatorEmployeeIdSnapshot" = EXCLUDED."operatorEmployeeIdSnapshot",
        "operatorTeamSnapshot" = EXCLUDED."operatorTeamSnapshot",
        "operatorPositionSnapshot" = EXCLUDED."operatorPositionSnapshot",
        "sourceShiftLabel" = EXCLUDED."sourceShiftLabel", "updatedAt" = CURRENT_TIMESTAMP
    `);
  } else {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "Schedule" (
        "id", "userId", "shiftId", "locationId", "date", "status", "notes",
        "operatorNameSnapshot", "operatorEmployeeIdSnapshot", "operatorTeamSnapshot",
        "operatorPositionSnapshot", "importSourceKey", "sourceShiftLabel", "createdAt", "updatedAt"
      ) VALUES ${Prisma.join(tuples)}
      ON CONFLICT ("userId", "date") DO UPDATE SET
        "shiftId" = EXCLUDED."shiftId", "locationId" = EXCLUDED."locationId",
        "status" = EXCLUDED."status", "notes" = EXCLUDED."notes",
        "operatorNameSnapshot" = EXCLUDED."operatorNameSnapshot",
        "operatorEmployeeIdSnapshot" = EXCLUDED."operatorEmployeeIdSnapshot",
        "operatorTeamSnapshot" = EXCLUDED."operatorTeamSnapshot",
        "operatorPositionSnapshot" = EXCLUDED."operatorPositionSnapshot",
        "importSourceKey" = EXCLUDED."importSourceKey",
        "sourceShiftLabel" = EXCLUDED."sourceShiftLabel", "updatedAt" = CURRENT_TIMESTAMP
    `);
  }
}

export async function upsertStandardRosterSchedules(tx: Prisma.TransactionClient, rows: StandardRosterScheduleWrite[]) {
  const accountRows = rows.filter((row) => row.userId !== null);
  const snapshotRows = rows.filter((row) => row.userId === null);
  for (let i = 0; i < accountRows.length; i += BATCH_SIZE) await upsertChunk(tx, accountRows.slice(i, i + BATCH_SIZE), false);
  for (let i = 0; i < snapshotRows.length; i += BATCH_SIZE) await upsertChunk(tx, snapshotRows.slice(i, i + BATCH_SIZE), true);
  return rows.length;
}

export interface RosterPlanEntryWrite {
  planKey: 'TA2026' | 'RAFI';
  sourceTab: string;
  sourceRow: number;
  date: string;
  operatorName: string;
  team: string | null;
  position: string | null;
  shiftCode: string;
}

export async function upsertRosterPlanEntries(tx: Prisma.TransactionClient, rows: RosterPlanEntryWrite[]) {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const tuples = rows.slice(i, i + BATCH_SIZE).map((row) => Prisma.sql`(
      ${`roster_plan_${randomUUID()}`}, ${row.planKey}, ${row.sourceTab}, ${row.sourceRow}, ${row.date},
      ${row.operatorName}, ${row.team}, ${row.position}, ${row.shiftCode}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    )`);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "OperatorRosterPlanEntry" (
        "id", "planKey", "sourceTab", "sourceRow", "date", "operatorName", "team", "position", "shiftCode", "createdAt", "updatedAt"
      ) VALUES ${Prisma.join(tuples)}
      ON CONFLICT ("planKey", "sourceTab", "sourceRow", "date") DO UPDATE SET
        "operatorName" = EXCLUDED."operatorName", "team" = EXCLUDED."team",
        "position" = EXCLUDED."position", "shiftCode" = EXCLUDED."shiftCode", "updatedAt" = CURRENT_TIMESTAMP
    `);
  }
  return rows.length;
}
