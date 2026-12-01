import { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';

export interface UserDeletionBlocker {
  label: string;
  count: number;
}

type UserDeletionDbClient = PrismaClient | Prisma.TransactionClient;

/** Lists every known user-owned/history relation that must remain intact on account deletion. */
export async function getUserDeletionBlockers(
  userId: string,
  client: UserDeletionDbClient = prisma
): Promise<UserDeletionBlocker[]> {
  const rows = await client.$queryRaw<{ label: string; count: number }[]>`
    SELECT label, count FROM (
      SELECT 'jadwal operator' AS label, COUNT(*)::int AS count FROM "Schedule" WHERE "userId" = ${userId}
      UNION ALL SELECT 'absensi', COUNT(*)::int FROM "Attendance" WHERE "userId" = ${userId}
      UNION ALL SELECT 'validasi absensi oleh akun', COUNT(*)::int FROM "Attendance" WHERE "verifiedBy" = ${userId}
      UNION ALL SELECT 'pengajuan cuti/izin milik akun', COUNT(*)::int FROM "LeaveRequest" WHERE "userId" = ${userId}
      UNION ALL SELECT 'riwayat peran Reviewer/Team Lead/Manager pada pengajuan cuti/izin', COUNT(*)::int FROM "LeaveRequest" WHERE "reviewerId" = ${userId} OR "teamLeadId" = ${userId} OR "managerId" = ${userId}
      UNION ALL SELECT 'riwayat peran Lead Operator pada pengajuan cuti/izin', COUNT(*)::int FROM "LeaveRequest" WHERE "leadOperatorId" = ${userId}
      UNION ALL SELECT 'keputusan cuti/izin', COUNT(*)::int FROM "LeaveRequest" WHERE "reviewedById" = ${userId}
      UNION ALL SELECT 'pengajuan pergantian shift sebagai pemohon', COUNT(*)::int FROM "ShiftExchange" WHERE "requesterId" = ${userId}
      UNION ALL SELECT 'pengajuan pergantian shift sebagai target', COUNT(*)::int FROM "ShiftExchange" WHERE "targetUserId" = ${userId}
      UNION ALL SELECT 'keputusan pergantian shift', COUNT(*)::int FROM "ShiftExchange" WHERE "reviewedById" = ${userId}
      UNION ALL SELECT 'serah terima shift sebagai operator keluar', COUNT(*)::int FROM "Handover" WHERE "outgoingOperatorId" = ${userId}
      UNION ALL SELECT 'serah terima shift sebagai operator masuk', COUNT(*)::int FROM "Handover" WHERE "incomingOperatorId" = ${userId}
      UNION ALL SELECT 'checklist HSSE', COUNT(*)::int FROM "HSSEChecklist" WHERE "operatorId" = ${userId}
      UNION ALL SELECT 'notifikasi', COUNT(*)::int FROM "Notification" WHERE "userId" = ${userId}
      UNION ALL SELECT 'program kerja sebagai PIC', COUNT(*)::int FROM "ProgramKerja" WHERE "picId" = ${userId}
      UNION ALL SELECT 'unggahan bukti program kerja', COUNT(*)::int FROM "ProgramKerja" WHERE "evidenceUploadedById" = ${userId}
      UNION ALL SELECT 'riwayat progres program kerja', COUNT(*)::int FROM "ProgramKerjaProgressLog" WHERE "userId" = ${userId}
      UNION ALL SELECT 'riwayat update program kerja', COUNT(*)::int FROM "ProgramUpdate" WHERE "userId" = ${userId}
      UNION ALL SELECT 'riwayat perubahan jadwal program', COUNT(*)::int FROM "ProgramKerjaScheduleHistory" WHERE "changedById" = ${userId}
      UNION ALL SELECT 'riwayat realisasi program', COUNT(*)::int FROM "ProgramKerjaRealizationLog" WHERE "changedById" = ${userId}
      UNION ALL SELECT 'penyelesaian tugas program kerja', COUNT(*)::int FROM "ProgramKerjaTask" WHERE "doneById" = ${userId}
      UNION ALL SELECT 'pengumuman yang ditargetkan kepada akun', COUNT(*)::int FROM "Announcement" WHERE "targetType" = 'OPERATOR' AND "targetId" = ${userId}
      UNION ALL SELECT 'pengumuman yang dibuat', COUNT(*)::int FROM "Announcement" WHERE "createdById" = ${userId}
      UNION ALL SELECT 'laporan operasional yang diunggah', COUNT(*)::int FROM "OperationalReport" WHERE "uploadedById" = ${userId}
      UNION ALL SELECT 'riwayat impor data', COUNT(*)::int FROM "DataImport" WHERE "importedById" = ${userId}
      UNION ALL SELECT 'laporan Info ORF', COUNT(*)::int FROM "InfoOrfReport" WHERE "recordedById" = ${userId}
      UNION ALL SELECT 'pembaruan Next Cargo', COUNT(*)::int FROM "NextCargo" WHERE "lastUpdatedById" = ${userId}
      UNION ALL SELECT 'penugasan reviewer/Team Lead/Manager/Lead Operator pada TeamConfig', COUNT(*)::int FROM "TeamConfig" WHERE "reviewerId" = ${userId} OR "teamLeadId" = ${userId} OR "managerId" = ${userId} OR "leadOperatorId" = ${userId}
      UNION ALL SELECT 'penugasan Global Team Lead', COUNT(*)::int FROM "GlobalApprovalConfig" WHERE "teamLeadId" = ${userId}
      UNION ALL SELECT 'aktivitas audit yang dibuat akun', COUNT(*)::int FROM "AuditLog" WHERE "userId" = ${userId}
    ) relations WHERE count > 0
  `;
  return rows;
}
