import { prisma } from '@/lib/db/prisma';
import { LeaveType, Prisma, RequestStatus, Role, ScheduleStatus } from '@prisma/client';
import { recordAuditLog } from './auditService';
import { createNotification } from './notificationService';
import { deleteEvidenceForRejectedRecord } from './evidenceCleanupService';
import { assertLeaveQuotaAvailable, getLeaveQuotaAvailability } from './leaveQuotaService';

export interface SubmitLeaveParams {
  userId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  reason: string;
  telepon?: string;
  alamatCuti?: string;
  penyerahanTugas?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentMime?: string;
  attachmentSize?: number;
  driveFileId?: string;
  driveWebViewLink?: string;
  storageProvider?: string;
  storagePath?: string;
}

export type ApprovalStage = 'REVIEWER' | 'TEAM_LEAD' | 'GLOBAL_TEAM_LEAD' | 'LEAD_OPERATOR' | 'MANAGER';

export const APPROVAL_STAGES: ApprovalStage[] = ['GLOBAL_TEAM_LEAD', 'LEAD_OPERATOR', 'MANAGER'];

/** Tahap berikutnya setelah tahap tertentu disetujui (null = tahap akhir). */
export const NEXT_APPROVAL_STAGE: Record<ApprovalStage, ApprovalStage | null> = {
  REVIEWER: 'TEAM_LEAD',
  TEAM_LEAD: 'MANAGER',
  GLOBAL_TEAM_LEAD: 'LEAD_OPERATOR',
  LEAD_OPERATOR: 'MANAGER',
  MANAGER: null,
};

/** Label Indonesia per tahap approval. */
export const APPROVAL_STAGE_LABELS: Record<ApprovalStage, string> = {
  REVIEWER: 'Menunggu Team Reviewer',
  TEAM_LEAD: 'Menunggu Team Lead',
  GLOBAL_TEAM_LEAD: 'Menunggu Team Lead',
  LEAD_OPERATOR: 'Menunggu Lead Operator',
  MANAGER: 'Menunggu Manager',
};

/** Konfigurasi hak cuti operasional (sumber: template Formulir Permohonan Cuti). */
export const LEAVE_CONFIG = {
  hakCutiBerjalan: 12, // hak cuti tahunan per periode
  cutiBesar: 0, // cuti besar (belum ada ketentuan khusus di template)
  periodeMulaiBulan: 9, // September (sesuai template: 1 Sep YYYY - 1 Sep YYYY+1)
  joinedDateDefault: '2025-09-01',
};

export interface ProcessLeaveApprovalParams {
  requestId: string;
  approverId: string;
  /** Tahap yang diproses — HARUS sama dengan approvalStage request saat ini. */
  stage: ApprovalStage;
  status: 'APPROVED' | 'REJECTED';
  note?: string;
}

export interface LeaveEntitlement {
  hakCutiBerjalan: number;
  cutiBesar: number;
  cutiTelahDiambil: number;
  sisaCuti: number;
  periodePengambilan: string;
  tanggalMasuk: string; // format Indonesia, mis. "1 September 2025"
  tanggalMasukRaw: string; // YYYY-MM-DD
}

/**
 * Status tampilan pengajuan sesuai alur approval 3 tahap.
 * - APPROVED  -> "Disetujui"
 * - REJECTED  -> "Ditolak"
 * - PENDING   -> "Menunggu Reviewer" | "Menunggu Team Lead" | "Menunggu Manager"
 */
export function getLeaveDisplayStatus(status: RequestStatus, approvalStage?: string | null): string {
  if (status === RequestStatus.APPROVED) return 'Disetujui';
  if (status === RequestStatus.REJECTED) return 'Ditolak';
  const stage = (approvalStage as ApprovalStage | undefined) || 'REVIEWER';
  return APPROVAL_STAGE_LABELS[stage] || 'Menunggu Reviewer';
}

const INDO_MONTHS_FULL = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function formatIndoDate(dStr: string): string {
  const parts = dStr.split('-');
  if (parts.length < 3) return dStr;
  const day = parseInt(parts[2], 10);
  const month = INDO_MONTHS_FULL[parseInt(parts[1], 10) - 1];
  return `${day} ${month} ${parts[0]}`;
}

/** Konfigurasi Reviewer / Team Lead / Manager untuk sebuah tim roster (A/B/C). */
export async function getApprovalConfigForTeam(team?: string | null) {
  if (!team) return null;
  return prisma.teamConfig.findUnique({ where: { code: team } });
}

export async function assertNoPendingLeaveRequestsForRoutingChange(
  userId: string,
  nextTeam: string | null,
  nextRole: Role
): Promise<void> {
  const currentUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { team: true, role: true },
  });
  if (!currentUser) throw new Error('Akun tidak ditemukan.');

  const normalizedNextTeam = nextTeam?.trim().toUpperCase() || null;
  const currentTeam = currentUser.team?.trim().toUpperCase() || null;
  if (currentTeam === normalizedNextTeam && currentUser.role === nextRole) return;

  const pendingRequestCount = await prisma.leaveRequest.count({
    where: { userId, status: RequestStatus.PENDING },
  });
  if (pendingRequestCount > 0) {
    throw new Error(
      'Tim atau role akun tidak dapat diubah selama masih ada pengajuan cuti/izin yang menunggu persetujuan.'
    );
  }
}

export interface ApprovalConfigurationStatus {
  team: string | null;
  complete: boolean;
  missing: string[];
}

export async function getApprovalConfigurationStatus(team?: string | null): Promise<ApprovalConfigurationStatus> {
  if (!team) {
    return {
      team: null,
      complete: false,
      missing: ['Tim operator', 'Team Reviewer', 'Team Lead', 'Manager'],
    };
  }

  const config = await getApprovalConfigForTeam(team);
  const ids = [config?.reviewerId, config?.teamLeadId, config?.managerId].filter((id): id is string => Boolean(id));
  const accounts = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, role: true, isActive: true },
  });
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const validAssignment = (id: string | null, stage: 'reviewer' | 'teamLead' | 'manager') => {
    if (!id) return false;
    const account = byId.get(id);
    if (!account || !account.isActive) return false;
    if (stage === 'manager') return account.role === Role.MANAGER;
    return account.role !== Role.ADMIN && account.role !== Role.MANAGER;
  };
  const missing: string[] = [];
  if (!validAssignment(config?.reviewerId || null, 'reviewer')) missing.push('Team Reviewer');
  if (!validAssignment(config?.teamLeadId || null, 'teamLead')) missing.push('Team Lead');
  if (!validAssignment(config?.managerId || null, 'manager')) missing.push('Manager');
  if (config?.reviewerId && config.reviewerId === config.teamLeadId) missing.push('Team Reviewer dan Team Lead harus berbeda');
  if (config?.managerId && [config.reviewerId, config.teamLeadId].includes(config.managerId)) missing.push('Manager harus berbeda dari approver tahap sebelumnya');
  return { team, complete: missing.length === 0, missing };
}

/**
 * Memvalidasi kewenangan approver terhadap pemetaan akun eksplisit pada TeamConfig.
 */
export async function assertApprovalAuthority(
  request: { userId: string },
  approver: { id: string; role: string; isActive: boolean },
  stage: ApprovalStage,
  tx: Prisma.TransactionClient = prisma
): Promise<void> {
  if (!approver.isActive || approver.role === Role.ADMIN) {
    throw new Error('Akun ini tidak berwenang memproses persetujuan cuti.');
  }

  const operator = await tx.user.findUnique({
    where: { id: request.userId },
    select: { team: true },
  });
  if (!operator?.team) throw new Error('Tim operator belum dipetakan; approval tidak dapat diproses.');
  const config = await tx.teamConfig.findUnique({ where: { code: operator.team } });

  if (stage === 'REVIEWER') {
    if (approver.role !== Role.MANAGER && config?.reviewerId === approver.id) return;
    throw new Error('Hanya Reviewer dari tim operator yang berwenang memproses tahap ini.');
  }

  if (stage === 'GLOBAL_TEAM_LEAD') {
    const mapping = await tx.globalApprovalConfig.findFirst({ select: { teamLeadId: true } });
    if (mapping?.teamLeadId === approver.id) return;
    throw new Error('Hanya Global Team Lead yang berwenang memproses tahap ini.');
  }

  if (stage === 'LEAD_OPERATOR') {
    const config = await tx.teamConfig.findUnique({ where: { code: operator.team } });
    if (approver.role === Role.LEAD_OPERATOR && config?.leadOperatorId === approver.id) return;
    throw new Error('Hanya Lead Operator yang dipetakan untuk tim ini yang berwenang memproses tahap ini.');
  }

  if (stage === 'TEAM_LEAD') {
    if (approver.role !== Role.MANAGER && config?.teamLeadId === approver.id && config.teamLeadId !== config.managerId) return;
    throw new Error('Hanya Team Lead yang berwenang memproses tahap ini.');
  }

  if (stage === 'MANAGER') {
    if (approver.role === Role.MANAGER && config?.managerId === approver.id) return;
    throw new Error('Hanya Manager yang ditugaskan untuk tim operator yang berwenang memberikan keputusan akhir.');
  }

  throw new Error('Tahap approval tidak dikenali.');
}

/** Enumerasi daftar tanggal YYYY-MM-DD antara dua tanggal (inklusif). */
function listDatesBetween(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  if (endDate < startDate) return dates;
  const cursor = new Date(`${startDate}T00:00:00+07:00`);
  const end = new Date(`${endDate}T00:00:00+07:00`);
  let guard = 0;
  while (cursor <= end && guard < 400) {
    dates.push(cursor.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }));
    cursor.setDate(cursor.getDate() + 1);
    guard += 1;
  }
  return dates;
}


export async function submitLeaveRequest(params: SubmitLeaveParams) {
  if (params.endDate < params.startDate) {
    throw new Error('Tanggal selesai tidak boleh sebelum tanggal mulai.');
  }

  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: {
      name: true,
      employeeId: true,
      position: true,
      team: true,
      role: true,
      isActive: true,
      department: { select: { name: true } },
    },
  });

  if (!user) {
    throw new Error('Data karyawan/operator tidak ditemukan.');
  }
  if (!user.isActive) throw new Error('Akun karyawan tidak aktif.');

  const approvalConfig = await getApprovalConfigurationStatus(user.team);
  if (!approvalConfig.complete) {
    throw new Error(
      `Konfigurasi persetujuan tim ${user.team || 'belum dipetakan'} belum lengkap (${approvalConfig.missing.join(', ')}). Minta Admin melengkapi pemetaan approver sebelum mengajukan cuti.`
    );
  }
  if (params.type === LeaveType.LEAVE && user.team) {
    const availability = await getLeaveQuotaAvailability(user.team, params.startDate, params.endDate);
    const fullDates = availability.filter((day) => day.full).map((day) => day.date);
    if (fullDates.length) throw new Error(`Kuota cuti Tim ${user.team} penuh pada tanggal: ${fullDates.join(', ')}.`);
  }

  // Cegah konflik sejak pengajuan: jika sudah ada CUTI/IZIN yang APPROVED pada
  // rentang yang sama, jangan izinkan pengajuan baru (schedule final bertabrakan).
  const approvedOverlap = await prisma.leaveRequest.findFirst({
    where: {
      userId: params.userId,
      status: RequestStatus.APPROVED,
      startDate: { lte: params.endDate },
      endDate: { gte: params.startDate },
    },
    select: { startDate: true, endDate: true },
  });
  if (approvedOverlap) {
    throw new Error(
      `Gagal mengajukan: Anda sudah memiliki ${params.type} yang DISETUJUI pada rentang ${approvedOverlap.startDate} s/d ${approvedOverlap.endDate}. Ajukan pada tanggal lain.`
    );
  }

  let fullReason = params.reason;
  if (params.alamatCuti || params.penyerahanTugas || params.telepon) {
    fullReason = `${params.reason.trim()} ||| ${JSON.stringify({
      alamat: params.alamatCuti?.trim(),
      penyerahanTugas: params.penyerahanTugas?.trim(),
      telepon: params.telepon?.trim(),
    })}`;
  }

  return prisma.$transaction(async (tx) => {
    // Re-read routing inside the write transaction so a concurrent mapping
    // change cannot send this request to an outdated reviewer.
    const requestor = await tx.user.findUnique({
      where: { id: params.userId },
      select: { id: true, name: true, employeeId: true, team: true, role: true, isActive: true },
    });
    if (!requestor?.isActive || requestor.team !== user.team) {
      throw new Error('Data akun atau tim berubah saat pengajuan diproses. Muat ulang halaman lalu coba lagi.');
    }
    const currentConfig = await tx.teamConfig.findUnique({ where: { code: user.team || '' } });
    const approverIds = [currentConfig?.reviewerId, currentConfig?.teamLeadId, currentConfig?.managerId]
      .filter((id): id is string => Boolean(id));
    const approvers = await tx.user.findMany({
      where: { id: { in: approverIds } },
      select: { id: true, role: true, isActive: true },
    });
    const approverById = new Map(approvers.map((approver) => [approver.id, approver]));
    const reviewer = currentConfig?.reviewerId ? approverById.get(currentConfig.reviewerId) : null;
    const teamLead = currentConfig?.teamLeadId ? approverById.get(currentConfig.teamLeadId) : null;
    const manager = currentConfig?.managerId ? approverById.get(currentConfig.managerId) : null;
    if (
      !currentConfig
      || !reviewer?.isActive || reviewer.role === Role.ADMIN || reviewer.role === Role.MANAGER
      || !teamLead?.isActive || teamLead.role === Role.ADMIN || teamLead.role === Role.MANAGER
      || currentConfig.reviewerId === currentConfig.teamLeadId
      || currentConfig.managerId === currentConfig.reviewerId
      || currentConfig.managerId === currentConfig.teamLeadId
      || !manager?.isActive || manager.role !== Role.MANAGER
    ) {
      throw new Error(`Konfigurasi persetujuan tim ${user.team || 'belum dipetakan'} berubah atau belum lengkap. Hubungi Admin.`);
    }

    const request = await tx.leaveRequest.create({
      data: {
        userId: params.userId,
        teamSnapshot: requestor.team,
        requesterRoleSnapshot: requestor.role,
        type: params.type,
        startDate: params.startDate,
        endDate: params.endDate,
        reason: fullReason,
        attachmentUrl: params.attachmentUrl || params.driveWebViewLink || null,
        attachmentName: params.attachmentName || null,
        attachmentMime: params.attachmentMime || null,
        attachmentSize: params.attachmentSize || null,
        driveFileId: params.driveFileId || null,
        driveWebViewLink: params.driveWebViewLink || params.attachmentUrl || null,
        storageProvider: params.storageProvider || null,
        storagePath: params.storagePath || null,
        uploadedAt: (params.attachmentUrl || params.driveFileId || params.storagePath) ? new Date() : null,
        status: RequestStatus.PENDING,
        approvalStage: 'REVIEWER',
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            employeeId: true,
            username: true,
            position: true,
            department: true,
          },
        },
      },
    });

    const auditLog = await recordAuditLog({
      userId: params.userId,
      action: 'SUBMIT_LEAVE_REQUEST',
      entity: 'LeaveRequest',
      entityId: request.id,
      metadata: {
        type: params.type,
        startDate: params.startDate,
        endDate: params.endDate,
        hasProof: Boolean(request.driveFileId || request.attachmentUrl || request.storagePath),
        team: requestor.team,
        approvalStage: 'REVIEWER',
        assignedApproverId: currentConfig.reviewerId,
      },
    }, tx);
    if (!auditLog) throw new Error('Pengajuan tidak dapat dicatat pada audit log; perubahan dibatalkan.');

    await createNotification({
      userId: currentConfig.reviewerId!,
      type: 'LEAVE_STATUS',
      title: `Pengajuan ${params.type}: ${requestor.name}`,
      message: `Operator ${requestor.name} (${requestor.employeeId}) dari Tim ${requestor.team} mengajukan ${params.type} periode ${params.startDate} s/d ${params.endDate}. Mohon diproses sebagai Team Reviewer.`,
      link: '/approval-inbox',
    }, tx);

    return request;
  }, { maxWait: 10000, timeout: 20000 });
}


/**
 * Proses approval cuti berurutan 3 tahap (Reviewer -> Team Lead -> Manager).
 * - Setiap tahap hanya bisa diproses oleh pengguna yang berwenang pada tahap tersebut.
 * - Tidak bisa melompati tahap (sequential guard) dan tidak bisa diproses dua kali.
 * - Penolakan pada tahap mana pun menghentikan proses (status REJECTED).
 * - Approval final (Manager) menandai evidence final + memperbarui jadwal OFF.
 */
export async function processLeaveApproval(params: ProcessLeaveApprovalParams) {
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.leaveRequest.findUnique({
      where: { id: params.requestId },
      include: { user: true },
    });
    if (!existing) throw new Error('Pengajuan cuti/izin tidak ditemukan.');

    // FINAL-STATE GUARD — tidak boleh diproses ulang.
    if (existing.status !== RequestStatus.PENDING) {
      throw new Error('Pengajuan cuti/izin sudah memiliki status final — pemrosesan ulang tidak diizinkan.');
    }

    // SEQUENTIAL-STAGE GUARD — hanya tahap yang sedang berjalan yang boleh diproses.
    if (existing.approvalStage !== params.stage) {
      const currentLabel = getLeaveDisplayStatus(existing.status, existing.approvalStage);
      throw new Error(`Tahap yang diproses tidak sesuai. Saat ini pengajuan berada pada tahap: ${currentLabel}.`);
    }

    const approver = await tx.user.findUnique({
      where: { id: params.approverId },
      select: { id: true, name: true, role: true, position: true, isActive: true },
    });
    if (!approver) throw new Error('Akun approver tidak ditemukan.');

    // AUTHORITY GUARD — kewenangan tahap.
    await assertApprovalAuthority({ userId: existing.userId }, approver, params.stage, tx);

    const now = new Date();
    const decision = params.status;
    const note = params.note?.trim() || null;
    const nextStage = NEXT_APPROVAL_STAGE[params.stage];

    const quotaTeam = existing.teamSnapshot || existing.user.team;
    if (decision === 'APPROVED' && !nextStage && existing.type === LeaveType.LEAVE && quotaTeam) {
      await assertLeaveQuotaAvailable(tx, {
        team: quotaTeam,
        startDate: existing.startDate,
        endDate: existing.endDate,
        excludeRequestId: existing.id,
      });
    }

    // Bangun payload tahap (identitas approver + waktu keputusan).
    // Tipe `Record<string, unknown>` karena updateMany tidak menerima kolom relasi
    // (reviewedById dipakai sebagai kompatibilitas kolom lama).
    const data: Record<string, unknown> = {};
    if (params.stage === 'REVIEWER') {
      data.reviewerId = approver.id;
      data.reviewerName = approver.name;
      data.reviewerRole = approver.role;
      data.reviewerApprovedAt = now;
      data.reviewerNote = note;
    } else if (params.stage === 'TEAM_LEAD') {
      data.teamLeadId = approver.id;
      data.teamLeadName = approver.name;
      data.teamLeadRole = approver.role;
      data.teamLeadApprovedAt = now;
      data.teamLeadNote = note;
    } else if (params.stage === 'GLOBAL_TEAM_LEAD') {
      data.teamLeadId = approver.id;
      data.teamLeadName = approver.name;
      data.teamLeadRole = approver.role;
      data.teamLeadApprovedAt = now;
      data.teamLeadNote = note;
    } else if (params.stage === 'LEAD_OPERATOR') {
      data.leadOperatorId = approver.id;
      data.leadOperatorName = approver.name;
      data.leadOperatorRole = approver.role;
      data.leadOperatorApprovedAt = now;
      data.leadOperatorNote = note;
    } else if (params.stage === 'MANAGER') {
      data.managerId = approver.id;
      data.managerName = approver.name;
      data.managerRole = approver.role;
      data.managerApprovedAt = now;
      data.managerNote = note;
      // Kompatibilitas kolom lama.
      data.reviewedById = approver.id;
      data.reviewedAt = now;
    }

    if (decision === 'REJECTED') {
      data.status = RequestStatus.REJECTED;
    } else if (nextStage) {
      data.approvalStage = nextStage;
    } else {
      // Approval final Manager.
      data.status = RequestStatus.APPROVED;
      data.finalizedAt = now;
    }

    // Conditional write — concurrency-safe (hanya bila masih PENDING di tahap yang sama).
    const guarded = await tx.leaveRequest.updateMany({
      where: { id: params.requestId, status: RequestStatus.PENDING, approvalStage: params.stage },
      data: data as Prisma.LeaveRequestUpdateManyMutationInput,
    });
    if (guarded.count === 0) {
      throw new Error('Pengajuan sudah diproses oleh orang lain (status final atau tahap berubah).');
    }

    // ==================================================================
    // APPROVAL FINAL (Manager) — validasi konflik & pembaruan jadwal OFF.
    // ==================================================================
    if (decision === 'APPROVED' && !nextStage) {
      // 1. LeaveRequest lain (APPROVED/PENDING) yang tumpang tindih utk user sama.
      const overlappingLeave = await tx.leaveRequest.findFirst({
        where: {
          userId: existing.userId,
          id: { not: existing.id },
          startDate: { lte: existing.endDate },
          endDate: { gte: existing.startDate },
        },
        select: { status: true },
      });
      if (overlappingLeave) {
        const label = overlappingLeave.status === RequestStatus.APPROVED ? 'sudah disetujui' : 'masih PENDING';
        throw new Error(
          `Konflik: terdapat pengajuan cuti/izin lain (${label}) pada rentang ${existing.startDate} s/d ${existing.endDate}. Selesaikan konflik tersebut sebelum approval.`
        );
      }

      // 2. Tukar Hari OFF (ShiftExchange) PENDING yang melibatkan tanggal cuti ini.
      const datesArr: string[] = listDatesBetween(existing.startDate, existing.endDate);
      const pendingExchange = await tx.shiftExchange.findFirst({
        where: {
          status: RequestStatus.PENDING,
          OR: [
            { requesterId: existing.userId, requesterSchedule: { date: { in: datesArr } } },
            { targetUserId: existing.userId, targetSchedule: { date: { in: datesArr } } },
          ],
        },
        include: { requesterSchedule: true, targetSchedule: true },
      });
      if (pendingExchange) {
        const date = pendingExchange.requesterSchedule?.date ?? pendingExchange.targetSchedule?.date ?? '';
        throw new Error(
          `Konflik: tanggal ${date} memiliki pengajuan Tukar Hari OFF yang masih PENDING. Selesaikan dahulu pertukaran tersebut sebelum menyetujui cuti/izin.`
        );
      }


      // 3. Update jadwal final — status OFF pada rentang cuti (unique upsert userId+date).
      const leaveLabel = existing.type === LeaveType.SICK ? 'Sakit' : existing.type === LeaveType.PERMISSION ? 'Izin' : 'Cuti';
      const noteText = `${leaveLabel} — disetujui${note ? ` (${note})` : ''}`;
      const offShift = await tx.shift.findFirst({ where: { code: 'ORF_OFF' } });
      const fallbackLocation = await tx.location.findFirst({ orderBy: { name: 'asc' }, select: { id: true } });
      if (!offShift) {
        throw new Error('Shift OFF (ORF_OFF) tidak ditemukan — jadwal cuti tidak dapat dibuat. Hubungi Admin.');
      }
      if (!fallbackLocation) {
        throw new Error('Lokasi default tidak ditemukan — jadwal cuti tidak dapat dibuat. Hubungi Admin.');
      }
      for (const date of listDatesBetween(existing.startDate, existing.endDate)) {
        const schedule = await tx.schedule.findUnique({
          where: { userId_date: { userId: existing.userId, date } },
          include: { attendances: { select: { id: true, checkIn: true } } },
        });
        // Tanggal yang sudah dihadiri (check-in) TIDAK diubah (absensi tetap valid).
        if (schedule && schedule.attendances.some((a) => a.checkIn !== null)) continue;
        await tx.schedule.upsert({
          where: { userId_date: { userId: existing.userId, date } },
          update: { status: ScheduleStatus.OFF, notes: noteText },
          create: {
            userId: existing.userId,
            shiftId: offShift.id,
            locationId: fallbackLocation.id,
            date,
            status: ScheduleStatus.OFF,
            notes: noteText,
            operatorNameSnapshot: existing.user.name,
            operatorEmployeeIdSnapshot: existing.user.employeeId,
            operatorTeamSnapshot: existing.user.team,
            operatorPositionSnapshot: existing.user.position,
          },
        });
      }
    }

    const updated = await tx.leaveRequest.findUniqueOrThrow({ where: { id: params.requestId } });

    // Audit (dalam transaction yang sama).
    const approvalAudit = await recordAuditLog({
      userId: approver.id,
      action: decision === 'APPROVED' ? `APPROVE_LEAVE_${params.stage}` : `REJECT_LEAVE_${params.stage}`,
      entity: 'LeaveRequest',
      entityId: updated.id,
      metadata: {
        operatorId: existing.userId,
        operatorName: existing.user.name,
        type: existing.type,
        startDate: existing.startDate,
        endDate: existing.endDate,
        stage: params.stage,
        decision,
        note,
      },
    }, tx);
    if (!approvalAudit) throw new Error('Keputusan tidak dapat dicatat ke audit log; perubahan dibatalkan.');

    // Notifikasi operator (dalam transaction yang sama).
    const decisionText = decision === 'APPROVED' ? 'Disetujui' : 'Ditolak';
    const stageLabel = APPROVAL_STAGE_LABELS[params.stage];
    await createNotification({
      userId: existing.userId,
      type: 'LEAVE_STATUS',
      title: `Pengajuan ${existing.type}: ${stageLabel} ${decisionText}`,
      message: `Permohonan ${existing.type} Anda (${existing.startDate} s/d ${existing.endDate}) telah ${decisionText.toLowerCase()} pada tahap ${stageLabel}.${decision === 'APPROVED' && !nextStage ? ' Dokumen evidence cuti telah difinalisasi.' : ''}${note ? ` Catatan: ${note}` : ''}`,
      link: '/operator/requests',
    }, tx);

    // Approver berikutnya di tahap selanjutnya.
    if (decision === 'APPROVED' && nextStage) {
      const teamConfig = await tx.teamConfig.findUnique({ where: { code: existing.user.team || '' } });
      const nextApproverId = nextStage === 'TEAM_LEAD'
        ? teamConfig?.teamLeadId
        : nextStage === 'MANAGER'
          ? teamConfig?.managerId
          : nextStage === 'LEAD_OPERATOR'
            ? teamConfig?.leadOperatorId
            : null;
      if (!nextApproverId || (nextStage === 'LEAD_OPERATOR' && nextApproverId === teamConfig?.managerId)) {
        throw new Error(`Konfigurasi ${nextStage === 'TEAM_LEAD' ? 'Team Lead' : nextStage === 'LEAD_OPERATOR' ? 'Lead Operator' : 'Manager'} tim operator tidak tersedia.`);
      }
      const nextApprover = await tx.user.findUnique({
        where: { id: nextApproverId },
        select: { role: true, isActive: true },
      });
      if (
        !nextApprover?.isActive
        || nextApprover.role === Role.ADMIN
        || (nextStage === 'LEAD_OPERATOR' && nextApprover.role !== Role.LEAD_OPERATOR)
        || (nextStage === 'MANAGER' && nextApprover.role !== Role.MANAGER)
        || (nextStage === 'TEAM_LEAD' && nextApprover.role === Role.MANAGER)
      ) {
        throw new Error(`Konfigurasi ${nextStage === 'TEAM_LEAD' ? 'Team Lead' : nextStage === 'LEAD_OPERATOR' ? 'Lead Operator' : 'Manager'} tim operator tidak valid atau akun tidak aktif.`);
      }
      await createNotification({
        userId: nextApproverId,
        type: 'LEAVE_STATUS',
        title: nextStage === 'LEAD_OPERATOR'
          ? `Pengajuan ${existing.type} menunggu persetujuan Lead Operator`
          : nextStage === 'TEAM_LEAD'
            ? `Pengajuan ${existing.type} menunggu persetujuan Team Lead`
            : `Pengajuan ${existing.type} menunggu keputusan Manager`,
        message: nextStage === 'LEAD_OPERATOR'
          ? `Permohonan ${existing.type} ${existing.user.name} (${existing.startDate} s/d ${existing.endDate}) telah disetujui Team Lead. Mohon diproses sebagai Lead Operator.`
          : nextStage === 'TEAM_LEAD'
            ? `Permohonan ${existing.type} ${existing.user.name} (${existing.startDate} s/d ${existing.endDate}) telah disetujui Team Reviewer. Mohon diproses sebagai Team Lead.`
            : `Permohonan ${existing.type} ${existing.user.name} (${existing.startDate} s/d ${existing.endDate}) telah disetujui Team Lead. Mohon diberikan keputusan akhir.`,
        link: '/approval-inbox',
      }, tx);
    }

    return { request: updated, status: updated.status };
  }, { maxWait: 10000, timeout: 20000 });

  if (result.status === RequestStatus.REJECTED) {
    // REJECTED -> evidence dibersihkan, request TETAP disimpan (histori).
    try {
      await deleteEvidenceForRejectedRecord('LeaveRequest', params.requestId, params.approverId);
    } catch (error) {
      console.error('[LeaveRequest] evidence cleanup after reject failed:', error);
    }
  }
  return result.request;
}


/**
 * Perhitungan hak cuti otomatis untuk auto-fill Formulir Permohonan Cuti.
 * Mengikuti template: hak 12 hari, periode 1 September YYYY - 1 September YYYY+1.
 */
export async function getLeaveEntitlement(userId: string, referenceDate?: string): Promise<LeaveEntitlement> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { joinedDate: true },
  });

  const today = referenceDate || new Date().toISOString().substring(0, 10);
  const todayYear = parseInt(today.substring(0, 4), 10);
  const todayMonth = parseInt(today.substring(5, 7), 10);
  const startMonth = LEAVE_CONFIG.periodeMulaiBulan; // 9 (September)
  const periodStartYear = todayMonth >= startMonth ? todayYear : todayYear - 1;
  const periodStart = `${periodStartYear}-${startMonth.toString().padStart(2, '0')}-01`;
  const endMonth = startMonth === 1 ? 12 : startMonth - 1;
  const endYear = endMonth === 12 ? periodStartYear : periodStartYear + 1;
  const endMonthDays = new Date(endYear, endMonth, 0).getDate();
  const periodEnd = `${endYear}-${endMonth.toString().padStart(2, '0')}-${endMonthDays.toString().padStart(2, '0')}`;

  const approvedLeaves = await prisma.leaveRequest.findMany({
    where: {
      userId,
      status: RequestStatus.APPROVED,
      type: LeaveType.LEAVE,
      startDate: { lte: periodEnd },
      endDate: { gte: periodStart },
    },
    select: { startDate: true, endDate: true },
  });

  const takenLeaveDays = new Set<string>();
  for (const l of approvedLeaves) {
    const startDate = l.startDate > periodStart ? l.startDate : periodStart;
    const endDate = l.endDate < periodEnd ? l.endDate : periodEnd;
    for (const date of listDatesBetween(startDate, endDate)) takenLeaveDays.add(date);
  }
  const cutiTelahDiambil = takenLeaveDays.size;

  const hakCutiBerjalan = LEAVE_CONFIG.hakCutiBerjalan;
  const cutiBesar = LEAVE_CONFIG.cutiBesar;
  const sisaCuti = Math.max(0, hakCutiBerjalan - cutiTelahDiambil);
  const monthLabel = INDO_MONTHS_FULL[startMonth - 1];

  const tanggalMasukRaw = user?.joinedDate || LEAVE_CONFIG.joinedDateDefault;
  return {
    hakCutiBerjalan,
    cutiBesar,
    cutiTelahDiambil,
    sisaCuti,
    periodePengambilan: `1 ${monthLabel} ${periodStartYear} – 1 ${monthLabel} ${periodStartYear + 1}`,
    tanggalMasuk: formatIndoDate(tanggalMasukRaw),
    tanggalMasukRaw,
  };
}

/**
 * Daftar pengajuan yang MENUNGGU user ini (antrian approval tahap Reviewer/Team Lead/Manager).
 * Digunakan untuk tab "Persetujuan Tim" pada halaman operator & daftar manager.
 */
async function getPendingLeaveApprovalWhereForUser(
  userId: string
): Promise<Prisma.LeaveRequestWhereInput | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, isActive: true },
  });
  if (!user || !user.isActive || user.role === Role.ADMIN) return null;

  const or: Prisma.LeaveRequestWhereInput[] = [];
  const configs = await prisma.teamConfig.findMany({
    where: { OR: [{ reviewerId: user.id }, { teamLeadId: user.id }, { leadOperatorId: user.id }, { managerId: user.id }] },
    select: { code: true, reviewerId: true, teamLeadId: true, leadOperatorId: true, managerId: true },
  });
  const globalConfig = await prisma.globalApprovalConfig.findFirst({ where: { teamLeadId: user.id }, select: { id: true } });
  if (globalConfig) or.push({ approvalStage: 'GLOBAL_TEAM_LEAD' });
  for (const config of configs) {
    if (user.role !== Role.MANAGER && config.reviewerId === user.id) {
      or.push({ approvalStage: 'REVIEWER', user: { team: config.code } });
    }
    if (user.role !== Role.MANAGER && config.teamLeadId === user.id && config.teamLeadId !== config.managerId) {
      or.push({ approvalStage: 'TEAM_LEAD', user: { team: config.code } });
    }
    if (user.role === Role.MANAGER && config.managerId === user.id) {
      or.push({ approvalStage: 'MANAGER', user: { team: config.code } });
    }
    if (user.role === Role.LEAD_OPERATOR && config.leadOperatorId === user.id) {
      or.push({ approvalStage: 'LEAD_OPERATOR', user: { team: config.code } });
    }
  }

  if (!or.length) return null;
  return { status: RequestStatus.PENDING, OR: or };
}

export async function getPendingLeaveApprovalCountForUser(userId: string): Promise<number> {
  const where = await getPendingLeaveApprovalWhereForUser(userId);
  return where ? prisma.leaveRequest.count({ where }) : 0;
}

export async function getPendingLeaveApprovalsForUser(userId: string) {
  const where = await getPendingLeaveApprovalWhereForUser(userId);
  if (!where) return [];

  return prisma.leaveRequest.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          username: true,
          employeeId: true,
          position: true,
          team: true,
          department: true,
        },
      },
      reviewedBy: { select: { id: true, name: true, position: true } },
    },
  });
}

export async function hasApprovalInboxScope(userId: string): Promise<boolean> {
  const [assignments, global] = await Promise.all([prisma.teamConfig.count({
    where: {
      OR: [{ reviewerId: userId }, { teamLeadId: userId }, { leadOperatorId: userId }, { managerId: userId }],
    },
  }), prisma.globalApprovalConfig.count({ where: { teamLeadId: userId } })]);
  return assignments > 0 || global > 0;
}


export async function getOperatorLeaveRequests(userId: string) {
  return prisma.leaveRequest.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    include: {
      reviewedBy: {
        select: { name: true, position: true },
      },
      user: {
        select: {
          id: true,
          name: true,
          username: true,
          employeeId: true,
          position: true,
          team: true,
          department: true,
        },
      },
    },
  });
}

export async function getLeaveRequestsVisibleToUser(userId: string, role: Role) {
  const assignments = role === Role.ADMIN
    ? []
    : await prisma.teamConfig.findMany({
        where: {
          OR: [{ reviewerId: userId }, { teamLeadId: userId }, { managerId: userId }],
        },
        select: { code: true, reviewerId: true, teamLeadId: true, managerId: true },
      });
  const teamCodes = assignments.map(({ code }) => code);
  if (role !== Role.ADMIN && teamCodes.length === 0) return [];

  const requests = await prisma.leaveRequest.findMany({
    where: role === Role.ADMIN ? {} : { user: { team: { in: teamCodes } } },
    orderBy: { createdAt: 'desc' },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          username: true,
          employeeId: true,
          position: true,
          team: true,
          avatarUrl: true,
          department: true,
        },
      },
      reviewedBy: {
        select: {
          id: true,
          name: true,
          position: true,
        },
      },
    },
  });
  return requests.map((request) => ({
    ...request,
    canAct: role === Role.MANAGER
      && request.status === RequestStatus.PENDING
      && assignments.some((assignment) =>
        assignment.code === request.user.team
        && (
          (request.approvalStage === 'REVIEWER' && assignment.reviewerId === userId)
          || (request.approvalStage === 'TEAM_LEAD'
            && assignment.teamLeadId === userId
            && assignment.teamLeadId !== assignment.managerId)
          || (request.approvalStage === 'MANAGER' && assignment.managerId === userId)
        )
      ),
  }));
}

/**
 * Searches active employees by Name, Username, or Employee ID (NIP)
 */
export async function searchEmployeesForLeave(query: string, limit = 10) {
  const trimmed = query.trim();
  if (!trimmed) {
    return prisma.user.findMany({
      where: { isActive: true, role: Role.OPERATOR },
      take: limit,
      select: {
        id: true,
        name: true,
        username: true,
        employeeId: true,
        position: true,
        role: true,
        team: true,
        department: { select: { id: true, name: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  return prisma.user.findMany({
    where: {
      isActive: true,
      role: Role.OPERATOR,
      OR: [
        { name: { contains: trimmed, mode: 'insensitive' } },
        { username: { contains: trimmed, mode: 'insensitive' } },
        { employeeId: { contains: trimmed, mode: 'insensitive' } },
      ],
    },
    take: limit,
    select: {
      id: true,
      name: true,
      username: true,
      employeeId: true,
      position: true,
      role: true,
      team: true,
      department: { select: { id: true, name: true } },
    },
    orderBy: { name: 'asc' },
  });
}
