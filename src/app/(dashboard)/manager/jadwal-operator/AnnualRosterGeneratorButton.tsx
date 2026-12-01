'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, WandSparkles } from 'lucide-react';
import { toast } from 'sonner';
import { generateAnnualRosterAction, previewAnnualRosterAction } from '@/server/actions/annualRosterActions';
import type { AnnualRosterPreview, RosterTeam } from '@/server/services/annualRosterService';

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
type TeamAssignments = Record<string, RosterTeam | null>;

export function AnnualRosterGeneratorButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<AnnualRosterPreview | null>(null);
  const [assignments, setAssignments] = useState<TeamAssignments>({});
  const [month, setMonth] = useState(1);
  const [busy, setBusy] = useState(false);

  async function loadPreview(nextMonth = month, nextAssignments = assignments) {
    setBusy(true);
    try {
      const result = await previewAnnualRosterAction(2026, 2027, nextAssignments, nextMonth);
      if (!result.success) {
        setPreview(null);
        toast.error(result.error);
        return;
      }
      setPreview(result.preview);
      setMonth(nextMonth);
      setAssignments(Object.fromEntries(result.preview.operators.map((operator) => [operator.id, operator.assignedTeam])));
    } finally {
      setBusy(false);
    }
  }

  async function changeTeam(userId: string, team: RosterTeam | null) {
    const next = { ...assignments, [userId]: team };
    setAssignments(next);
    await loadPreview(month, next);
  }

  async function saveRoster() {
    if (!preview) return;
    if (preview.missingPhaseTeams.length) return toast.error('Fase 2026 tidak valid untuk Team ' + preview.missingPhaseTeams.join(', ') + '. Jadwal tidak dapat dibuat.');
    if (preview.targetScheduleCount > 0) return toast.error('Tahun 2027 sudah memiliki jadwal; data tidak ditimpa.');
    const offRows = preview.unassignedOperators.length * preview.daysInYear;
    const confirmed = window.confirm('Simpan ' + preview.expectedRows.toLocaleString('id-ID') + ' jadwal tahun 2027? ' + offRows.toLocaleString('id-ID') + ' entri OFF akan dibuat untuk operator tanpa penempatan. Sumber fase 2026 tidak diubah. Jadwal 2027 dibuat satu kali dan tidak ditimpa jika sudah tersimpan.');
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await generateAnnualRosterAction(2026, 2027, assignments);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      toast.success(result.result.created.toLocaleString('id-ID') + ' jadwal 2027 berhasil disimpan.');
      setOpen(false);
      setPreview(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const canSave = Boolean(preview && preview.expectedRows > 0 && preview.targetScheduleCount === 0 && preview.missingPhaseTeams.length === 0);

  return <>
    <button type="button" onClick={() => { setOpen(true); void loadPreview(1, {}); }} className="inline-flex items-center gap-2 rounded-lg border border-[#BBDFF5] bg-white px-3 py-2 text-xs font-bold text-[#0B3568] hover:bg-[#F3F8FC]">
      <WandSparkles className="h-4 w-4" /> Generate Jadwal 2027
    </button>
    {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-3" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setOpen(false); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="annual-roster-title" className="max-h-[94vh] w-full max-w-6xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div><h2 id="annual-roster-title" className="text-lg font-black text-[#092B57]">Generate Jadwal Operator 2027</h2><p className="mt-1 text-xs text-slate-500">Siklus 4 hari Pg → 4 hari Mlm → 4 hari Off diteruskan dari fase terakhir 2026; siklus tidak reset saat pergantian bulan atau tahun.</p></div>
          <button type="button" disabled={busy} onClick={() => setOpen(false)} className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="Tutup">✕</button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Baris sumber roster 2026" value={preview?.sourceRows ?? 0} />
          <Stat label="Hari 2027" value={preview?.daysInYear ?? 365} />
          <Stat label="Baris yang akan disimpan" value={preview?.expectedRows ?? 0} />
          <Stat label="Jadwal yang sudah ada" value={preview?.targetScheduleCount ?? 0} danger={Boolean(preview?.targetScheduleCount)} />
        </div>

        {preview && <>
          {preview.missingPhaseTeams.length > 0 && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">Fase rotasi 2026 belum dapat dipastikan untuk Team {preview.missingPhaseTeams.join(', ')}. Tidak ada jadwal yang akan dibuat sampai sumber diperiksa.</p>}
          {preview.rotations.length > 0 && <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {preview.rotations.map((rotation) => <div key={rotation.team} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <strong className="text-[#0B3568]">Team {rotation.team}</strong><div className="mt-1 text-slate-600">31 Des 2026: <b>{rotation.dec31Shift}</b> → 1 Jan 2027: <b>{rotation.jan1Shift}</b></div>
              <div className="text-slate-500">Fase berasal dari {rotation.sourcePeople} identitas roster pada jadwal 2026.</div>
            </div>)}
          </div>}

          <div className="mt-4 rounded-lg border border-slate-200 p-3">
            <div className="mb-2 text-xs font-black text-[#0B3568]">Penempatan personel aktif tahun 2027</div>
            <p className="mb-2 text-[11px] text-slate-500">Operator tanpa team tetap masuk ke seluruh tanggal 2027 dengan status OFF. Pg/Mlm/Off mengikuti fase 4/4/4 team; perubahan penempatan di sini hanya berlaku pada snapshot jadwal baru.</p>
            <div className="max-h-44 overflow-auto">
              <table className="w-full min-w-[560px] text-left text-xs"><thead className="sticky top-0 bg-white text-slate-500"><tr><th className="p-2">Operator aktif</th><th className="p-2">Employee ID</th><th className="p-2">Team saat ini</th><th className="p-2">Team 2027</th></tr></thead>
                <tbody>{preview.operators.map((operator) => <tr key={operator.id} className="border-t border-slate-100"><td className="p-2 font-semibold text-slate-700">{operator.name}<span className="block text-[10px] font-normal text-slate-400">{operator.position}</span></td><td className="p-2 text-slate-600">{operator.employeeId}</td><td className="p-2 text-slate-600">{operator.currentTeam ?? 'OFF'}</td><td className="p-2"><select value={assignments[operator.id] ?? ''} onChange={(event) => void changeTeam(operator.id, (event.target.value || null) as RosterTeam | null)} className="field" aria-label={'Team 2027 ' + operator.name}><option value="">OFF — tanpa penempatan</option><option value="A">Team A</option><option value="B">Team B</option><option value="C">Team C</option></select></td></tr>)}</tbody>
              </table>
            </div>
            {preview.unassignedOperators.length > 0 && <p className="mt-2 rounded-md bg-slate-100 p-2 text-[11px] text-slate-700">Akan dijadwalkan OFF tanpa tim: {preview.unassignedOperators.map((operator) => operator.name).join(', ')}</p>}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-black text-[#0B3568]">Preview roster {MONTHS[month - 1]} 2027</div>
            <div className="flex items-center gap-2"><button type="button" disabled={busy || month <= 1} onClick={() => void loadPreview(month - 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold disabled:opacity-40">Bulan sebelumnya</button><select className="field py-1.5 text-xs" value={month} onChange={(event) => void loadPreview(Number(event.target.value))}>{MONTHS.map((name, index) => <option key={name} value={index + 1}>{name} 2027</option>)}</select><button type="button" disabled={busy || month >= 12} onClick={() => void loadPreview(month + 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold disabled:opacity-40">Bulan berikutnya</button></div>
          </div>
          <div className="mt-2 max-h-[42vh] overflow-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[800px] border-collapse text-left text-[11px]"><thead className="sticky top-0 bg-slate-50 text-slate-500"><tr><th className="p-2">Tanggal</th><th className="p-2">Nama Operator</th><th className="p-2">Tim</th><th className="p-2">Shift</th><th className="p-2">Status</th><th className="p-2">Periode Rotasi</th></tr></thead>
              <tbody>{preview.monthEntries.map((entry) => <tr key={entry.date + ':' + entry.userId} className="border-t border-slate-100"><td className="p-2 tabular-nums">{entry.date}</td><td className="p-2 font-semibold text-slate-700">{entry.name}</td><td className="p-2">{entry.team ? 'Team ' + entry.team : '—'}</td><td className="p-2"><span className={'rounded px-2 py-1 font-black ' + (entry.shift === 'Pg' ? 'bg-emerald-50 text-emerald-700' : entry.shift === 'Mlm' ? 'bg-[#0F315A] text-white' : entry.shift === 'OFF' ? 'bg-slate-200 text-slate-800' : 'bg-slate-100 text-slate-500')}>{entry.shift}</span></td><td className="p-2">{entry.shift === 'OFF' ? 'OFF · tidak ditempatkan' : entry.shift === 'Off' ? 'LIBUR' : 'WORK'}</td><td className="p-2 text-slate-500">{entry.rotationPeriod}</td></tr>)}</tbody>
            </table>
            {preview.monthEntries.length === 0 && <p className="p-4 text-center text-xs text-slate-500">Belum ada preview. Periksa kembali fase atau team operator.</p>}
          </div>
          {preview.targetScheduleCount > 0 && <p className="mt-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">Tahun 2027 sudah berisi jadwal. Generate ulang dinonaktifkan supaya data yang tersimpan tidak tertimpa.</p>}
        </>}

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => setOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600">Tutup</button>
          <button type="button" disabled={busy || !canSave} onClick={() => void saveRoster()} className="inline-flex items-center gap-2 rounded-lg bg-[#123B6D] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}Simpan Jadwal 2027</button>
        </div>
      </section>
    </div>}
  </>;
}

function Stat({ label, value, danger = false }: { label: string; value: number; danger?: boolean }) {
  return <div className={'rounded-lg border p-2 ' + (danger ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-slate-50')}><div className="text-[10px] text-slate-500">{label}</div><div className={'text-sm font-black ' + (danger ? 'text-red-700' : 'text-[#0B3568]')}>{value.toLocaleString('id-ID')}</div></div>;
}
