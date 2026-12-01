ALTER TABLE "Schedule"
  ADD COLUMN "importSourceKey" TEXT,
  ADD COLUMN "sourceShiftLabel" TEXT;

CREATE UNIQUE INDEX "Schedule_importSourceKey_key"
  ON "Schedule"("importSourceKey");

CREATE TABLE "OperatorRosterPlanEntry" (
  "id" TEXT NOT NULL,
  "planKey" TEXT NOT NULL,
  "sourceTab" TEXT NOT NULL,
  "sourceRow" INTEGER NOT NULL,
  "date" TEXT NOT NULL,
  "operatorName" TEXT NOT NULL,
  "team" TEXT,
  "position" TEXT,
  "shiftCode" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OperatorRosterPlanEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OperatorRosterPlanEntry_planKey_sourceTab_sourceRow_date_key"
  ON "OperatorRosterPlanEntry"("planKey", "sourceTab", "sourceRow", "date");
CREATE INDEX "OperatorRosterPlanEntry_planKey_date_team_idx"
  ON "OperatorRosterPlanEntry"("planKey", "date", "team");
