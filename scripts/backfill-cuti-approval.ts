/**
 * Backfill konfigurasi approval cuti (idempotent, NON-destructive):
 *   1. User.team diisi dari Schedule.notes roster ("Roster ORF | Team B | Field").
 *   2. User.joinedDate diisi default 2025-09-01 bila belum ada.
 *   3. TeamConfig (A/B/C) di-upsert: reviewerId + teamLeadId (+ managerId fallback).
 *
 * Pemetaan (berdasarkan roster resmi ORF — lihat prisma/regasDataRoster.ts):
 *   - Team A: Reviewer = Itqi Arradi, Team Lead = M. T Ibrahim (Supervisor/Lead Operator).
 *   - Team B: Reviewer = Qoni Fahman, Team Lead = M. T Ibrahim.
 *   - Team C: Reviewer = Andri Lusanto, Team Lead = M. T Ibrahim.
 *
 * Tahap final Manager dipetakan eksplisit ke Yosep Ismail Zulkarnain; jangan memilih
 * Manager secara acak karena akun Manager lain tidak otomatis menjadi final approver.
 *
 * Jalankan: npx tsx scripts/backfill-cuti-approval.ts
 */
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

const TEAM_CONFIGS: Array<{ code: string; name: string; reviewerName: string; teamLeadName: string | null }> = [
  { code: 'A', name: 'Team A', reviewerName: 'Itqi Arradi', teamLeadName: 'M. T Ibrahim' },
  { code: 'B', name: 'Team B', reviewerName: 'Qoni Fahman', teamLeadName: 'M. T Ibrahim' },
  { code: 'C', name: 'Team C', reviewerName: 'Andri Lusanto', teamLeadName: 'M. T Ibrahim' },
];

async function main() {
  // 1. Backfill User.team dari Schedule.notes + joinedDate default
  const users = await prisma.user.findMany({
    select: { id: true, name: true, team: true, joinedDate: true },
  });
  let teamAssigned = 0;
  let joinedAssigned = 0;
  for (const u of users) {
    const data: { team?: string; joinedDate?: string } = {};
    if (!u.team) {
      const sched = await prisma.schedule.findFirst({
        where: { userId: u.id, notes: { contains: 'Team ' } },
        orderBy: { date: 'desc' },
        select: { notes: true },
      });
      const m = sched?.notes?.match(/Team\s+([ABC])/i);
      if (m) {
        data.team = m[1].toUpperCase();
        teamAssigned++;
      }
    }
    if (!u.joinedDate) {
      data.joinedDate = '2025-09-01';
      joinedAssigned++;
    }
    if (Object.keys(data).length > 0) {
      await prisma.user.update({ where: { id: u.id }, data });
    }
  }
  console.log(`Backfill User: team=${teamAssigned} assigned, joinedDate=${joinedAssigned} assigned`);

  // 2. Resolve nama -> user
  const resolveByName = async (name: string) => {
    const u = await prisma.user.findFirst({ where: { name, isActive: true, archivedAt: null, role: { in: ['OPERATOR', 'LEAD_OPERATOR'] } }, select: { id: true } });
    return u?.id ?? null;
  };
  const manager = await prisma.user.findFirst({ where: { name: 'Yosep Ismail Zulkarnain', role: 'MANAGER', isActive: true }, select: { id: true } });
  if (!manager) throw new Error('Manager final approver aktif Yosep Ismail Zulkarnain tidak ditemukan. Tidak ada routing yang diubah.');

  // 3. Upsert TeamConfig
  for (const cfg of TEAM_CONFIGS) {
    const reviewerId = await resolveByName(cfg.reviewerName);
    const teamLeadId = cfg.teamLeadName ? await resolveByName(cfg.teamLeadName) : null;
    if (!reviewerId || !teamLeadId) throw new Error(`Approver aktif untuk Tim ${cfg.code} belum lengkap. Konfigurasi belum diubah.`);
    const row = await prisma.teamConfig.upsert({
      where: { code: cfg.code },
      update: {
        name: cfg.name,
        reviewerId,
        teamLeadId,
        managerId: manager.id,
      },
      create: {
        code: cfg.code,
        name: cfg.name,
        reviewerId,
        teamLeadId,
        managerId: manager.id,
      },
    });
    console.log(
      `TeamConfig ${cfg.code}: reviewer=${cfg.reviewerName}(${reviewerId ? 'OK' : 'NOT FOUND'}) teamLead=${teamLeadId ? 'OK' : 'NULL'}`
    );
  }

  const configs = await prisma.teamConfig.findMany();
  console.log('TeamConfig rows:', configs.length);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
