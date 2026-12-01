CREATE TABLE "ProgramKerjaAnnualPlan" (
  "id" TEXT NOT NULL,
  "programId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "target" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProgramKerjaAnnualPlan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProgramKerjaAnnualPlan_programId_year_key" ON "ProgramKerjaAnnualPlan"("programId", "year");
CREATE INDEX "ProgramKerjaAnnualPlan_year_idx" ON "ProgramKerjaAnnualPlan"("year");
ALTER TABLE "ProgramKerjaAnnualPlan" ADD CONSTRAINT "ProgramKerjaAnnualPlan_programId_fkey" FOREIGN KEY ("programId") REFERENCES "ProgramKerja"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ProgramKerjaMonthlyRealization" (
  "id" TEXT NOT NULL,
  "programId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "plan" INTEGER,
  "realization" INTEGER NOT NULL DEFAULT 0,
  "description" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProgramKerjaMonthlyRealization_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProgramKerjaMonthlyRealization_programId_year_month_key" ON "ProgramKerjaMonthlyRealization"("programId", "year", "month");
CREATE INDEX "ProgramKerjaMonthlyRealization_year_month_idx" ON "ProgramKerjaMonthlyRealization"("year", "month");
CREATE INDEX "ProgramKerjaMonthlyRealization_programId_year_idx" ON "ProgramKerjaMonthlyRealization"("programId", "year");
ALTER TABLE "ProgramKerjaMonthlyRealization" ADD CONSTRAINT "ProgramKerjaMonthlyRealization_programId_fkey" FOREIGN KEY ("programId") REFERENCES "ProgramKerja"("id") ON DELETE CASCADE ON UPDATE CASCADE;
