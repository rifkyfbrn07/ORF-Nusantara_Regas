/**
 * Content smoke test (dihapus setelah validasi):
 * memastikan HTML halaman memuat data roster & program kerja dari DB.
 * Jalankan: BASE_URL=http://localhost:3100 npx tsx prisma/regasContentSmoke.ts
 */
import { SignJWT } from 'jose';
import { PrismaClient } from '@prisma/client';
import { getRosterMonth } from '../src/server/services/rosterService';

const prisma = new PrismaClient();
const BASE = process.env.BASE_URL || 'http://localhost:3100';
const AUTH_SECRET = process.env.AUTH_SECRET!;

async function makeToken(u: { id: string; name: string; email: string | null; employeeId: string; role: string; position: string }) {
  return new SignJWT({ ...u, email: u.email || '', departmentId: null, avatarUrl: null, isActive: true })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(new TextEncoder().encode(AUTH_SECRET));
}

const check = (label: string, cond: boolean) =>
  console.log(`${cond ? 'OK ' : 'FAIL'} ${label}`);

async function fetchHtml(path: string, token: string): Promise<string> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { cookie: `fieldops_session_token=${token}` },
    redirect: 'manual',
    cache: 'no-store',
  });
  if (res.status !== 200) throw new Error(`${path} status ${res.status}`);
  return res.text();
}

async function main() {
  const manager = await prisma.user.findUnique({ where: { email: 'manager@fieldops.local' } });
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN', isActive: true } });
  const rosterOp = await prisma.user.findFirst({ where: { role: 'OPERATOR', isActive: true, mustChangePassword: false }, orderBy: { employeeId: 'asc' } });
  const erwin = await prisma.user.findFirst({ where: { name: 'Erwin', team: 'C' }, select: { id: true } });
  if (!manager || !admin || !rosterOp || !erwin) throw new Error('test users missing');
  const managerToken = await makeToken(manager);
  const adminToken = await makeToken(admin);
  const opToken = await makeToken(rosterOp);

  console.log('--- /manager/schedules (default dan Desember 2026) ---');
  const defaultScheduleHtml = await fetchHtml('/manager/schedules', adminToken);
  check('default langsung memuat Desember 2026 (tanggal Jakarta saat ini)', defaultScheduleHtml.includes('Desember 2026'));
  check('indikator tanggal hari ini menggunakan sorotan kuning', defaultScheduleHtml.includes('#FEF3C7'));
  check('alat tambah jadwal bulanan tetap tersedia', defaultScheduleHtml.includes('Atur Jadwal Bulanan'));
  check('impor Excel roster tetap tersedia', defaultScheduleHtml.includes('Impor workbook 2026'));
  check('generator jadwal tahunan tetap tersedia', defaultScheduleHtml.includes('Generate Jadwal 2027'));

  const decemberHtml = await fetchHtml('/manager/schedules?year=2026&month=12', managerToken);
  const decemberRoster = await getRosterMonth({ year: 2026, month: 12, includeContacts: false, includeTodayStatus: false });
  check('Ibrahim Abraham tidak muncul pada roster Desember', !decemberRoster.operators.some((operator) => operator.name === 'Ibrahim Abraham'));
  check('Erwin (DCS) tampil pada Team C', decemberHtml.includes('Erwin (DCS)'));
  check('Erwin (DCS) terhubung ke akun Team C yang sama', decemberRoster.operators.some((operator) => operator.name === 'Erwin (DCS)' && operator.team === 'C' && operator.id === erwin.id));
  check('Ekspor Excel roster tetap tersedia', decemberHtml.includes('Ekspor Excel'));
  const ibrahim = await prisma.user.findFirst({ where: { name: 'Ibrahim Abraham' }, select: { id: true } });
  const novemberAssignments = await prisma.schedule.count({ where: { userId: ibrahim?.id, date: { gte: '2026-11-01', lte: '2026-11-30' } } });
  check('riwayat jadwal November Ibrahim tetap ada', novemberAssignments > 0);

  console.log('--- /manager/program-kerja ---');
  const progHtml = await fetchHtml('/manager/program-kerja', managerToken);
  check('memuat judul Program Kerja 2026', progHtml.includes('Program Kerja 2026'));
  check('memuat Departemen Distribusi Gas & ORF', progHtml.includes('DEPARTEMEN DISTRIBUSI GAS'));
  check('memuat program Barton Chart', progHtml.includes('Pengadaan Barton Chart'));
  check('memuat program Drill HSSE', progHtml.includes('Kegiatan Drill HSSE'));
  check('memuat keterangan target 6 kali', progHtml.includes('Target pelaksanaan setahun 6 kali'));
  check('memuat kategori A. Pengadaan', progHtml.includes('A. Pengadaan'));
  check('memuat status ON PROGRESS', progHtml.includes('ON PROGRESS'));
  check('memuat status TIDAK TEREALISASI', progHtml.includes('TIDAK TEREALISASI'));

  console.log('--- /operator/jadwal-saya (Itqi Arradi) ---');
  const selfHtml = await fetchHtml('/operator/jadwal-saya?year=2026&month=9', opToken);
  check('memuat nama sendiri (Itqi Arradi)', selfHtml.includes('Itqi Arradi'));
  check('tab Jadwal Operator read-only tersedia', selfHtml.includes('Jadwal Operator'));
  check('TIDAK memuat contact operator lain', !selfHtml.includes('081806813068'));
  check('TIDAK menampilkan contact apa pun (showContacts=false)', !selfHtml.includes('08161404410'));
  const currentSelfHtml = await fetchHtml('/operator/jadwal-saya?year=2026&month=12', opToken);
  check('Jadwal Saya read-only menampilkan Erwin (DCS) untuk Team C', currentSelfHtml.includes('Erwin (DCS)'));

  console.log('\nCONTENT SMOKE SELESAI');
}

main()
  .catch((e) => {
    console.error('CONTENT SMOKE ERROR:', e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
