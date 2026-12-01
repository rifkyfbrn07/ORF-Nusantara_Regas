'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, WandSparkles } from 'lucide-react';
import { toast } from 'sonner';
import { generateAnnualRosterAction, previewAnnualRosterAction } from '@/server/actions/annualRosterActions';
import type { AnnualRosterPreview } from '@/server/services/annualRosterService';

export function AnnualRosterGeneratorButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [sourceYear, setSourceYear] = useState(2026);
  const [targetYear, setTargetYear] = useState(2027);
  const [preview, setPreview] = useState<AnnualRosterPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function loadPreview() {
    setBusy(true);
    setPreview(null);
    try {
      const result = await previewAnnualRosterAction(sourceYear, targetYear);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      setPreview(result.preview);
      setMapping(Object.fromEntries(result.preview.operators.map((operator) => [operator.sourceKey, operator.suggestedUserId ?? ''])));
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    if (!preview) return;
    const unmapped = preview.operators.filter((operator) => !mapping[operator.sourceKey]);
    if (unmapped.length) {
      toast.error(`Petakan semua operator terlebih dahulu: ${unmapped.map((operator) => operator.name).join(', ')}`);
      return;
    }
    if (preview.targetScheduleCount > 0) {
      toast.error(`Tahun ${targetYear} sudah berisi jadwal. Data tidak bisa ditimpa.`);
      return;
    }
    const confirmed = window.confirm(
      `Buat jadwal ${targetYear} dari pola ${sourceYear}? ${preview.sourceMissingCells.toLocaleString('id-ID')} sel jadwal kosong pada pola sumber akan tetap kosong. Jadwal tahun sumber tidak diubah.`
    );
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await generateAnnualRosterAction(sourceYear, targetYear, mapping);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      toast.success(`${result.result.created.toLocaleString('id-ID')} jadwal berhasil dibuat untuk ${targetYear}.`);
      setOpen(false);
      setPreview(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2 rounded-lg border border-[#BBDFF5] bg-white px-3 py-2 text-xs font-bold text-[#0B3568] hover:bg-[#F3F8FC]">
      <WandSparkles className="h-4 w-4" /> Generate Tahun Berikutnya
    </button>
    {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-3" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setOpen(false); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="annual-roster-title" className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div><h2 id="annual-roster-title" className="text-lg font-black text-[#092B57]">Generate Jadwal Tahunan</h2><p className="mt-1 text-xs text-slate-500">Pola shift diulang menurut urutan hari dalam tahun sumber. Jadwal yang sudah ada tidak ditimpa.</p></div>
          <button type="button" disabled={busy} onClick={() => setOpen(false)} className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="Tutup">✕</button>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <label className="text-xs font-bold text-slate-600">Tahun sumber<input type="number" min={2020} max={2100} value={sourceYear} onChange={(event) => { setSourceYear(Number(event.target.value)); setPreview(null); }} className="field mt-1 w-full" /></label>
          <label className="text-xs font-bold text-slate-600">Tahun tujuan<input type="number" min={2020} max={2100} value={targetYear} onChange={(event) => { setTargetYear(Number(event.target.value)); setPreview(null); }} className="field mt-1 w-full" /></label>
          <button type="button" disabled={busy || sourceYear === targetYear} onClick={loadPreview} className="self-end rounded-lg bg-[#123B6D] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Periksa Pola'}</button>
        </div>
        {preview && <div className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Entri sumber" value={preview.sourceScheduleCount} />
            <Stat label="Operator sumber" value={preview.sourceOperatorCount} />
            <Stat label="Hari tujuan" value={preview.targetDays} />
            <Stat label={`Entri tujuan ${targetYear}`} value={preview.targetScheduleCount} danger={preview.targetScheduleCount > 0} />
          </div>
          {preview.sourceScheduleCount === 0 && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">Tidak ada jadwal operator pada tahun sumber.</p>}
          {preview.sourceMissingCells > 0 && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Pola sumber memiliki {preview.sourceMissingCells.toLocaleString('id-ID')} sel operator/hari kosong. Sel kosong akan tetap kosong pada jadwal tujuan.</p>}
          {preview.targetScheduleCount > 0 && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">Tahun tujuan sudah memiliki jadwal. Generate dinonaktifkan agar tidak membuat jadwal ganda.</p>}
          <div className="max-h-72 overflow-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[620px] border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr><th className="p-2">Operator pada pola {sourceYear}</th><th className="p-2">Team sumber</th><th className="p-2">Operator aktif untuk {targetYear}</th></tr></thead>
              <tbody>{preview.operators.map((operator) => <tr key={operator.sourceKey} className="border-t border-slate-100">
                <td className="p-2 font-semibold text-slate-700">{operator.name}<span className="block text-[10px] font-normal text-slate-400">{operator.position ?? 'Posisi tidak tercatat'}</span></td>
                <td className="p-2 text-slate-600">{operator.team ?? '—'}</td>
                <td className="p-2"><select className="field w-full" value={mapping[operator.sourceKey] ?? ''} onChange={(event) => setMapping((current) => ({ ...current, [operator.sourceKey]: event.target.value }))}>
                  <option value="">Pilih operator aktif</option>{preview.activeOperators.map((user) => <option key={user.id} value={user.id}>{user.name} · {user.employeeId}{user.team ? ` · Team ${user.team}` : ''}</option>)}
                </select></td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" disabled={busy} onClick={() => setOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600">Batal</button>
            <button type="button" disabled={busy || !preview.sourceScheduleCount || preview.targetScheduleCount > 0} onClick={generate} className="inline-flex items-center gap-2 rounded-lg bg-[#123B6D] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}Tinjau & Simpan Jadwal</button>
          </div>
        </div>}
      </section>
    </div>}
  </>;
}

function Stat({ label, value, danger = false }: { label: string; value: number; danger?: boolean }) {
  return <div className={`rounded-lg border p-2 ${danger ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-slate-50'}`}><div className="text-[10px] text-slate-500">{label}</div><div className={`text-sm font-black ${danger ? 'text-red-700' : 'text-[#0B3568]'}`}>{value.toLocaleString('id-ID')}</div></div>;
}
