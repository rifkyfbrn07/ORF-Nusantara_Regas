'use client';

import React, { useState } from 'react';
import { CheckSquare, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { ProgramCategory as ProgramKerjaCategory, ProgramStatus } from '@prisma/client';
import { createProgramKerjaAction, updateProgramKerjaAction, saveProgramKerjaMonthlyAction } from '@/server/actions/programKerjaActions';
import type { ProgramKerjaDTO } from '@/server/services/programKerjaService';
import { Modal } from '@/components/ui/Modal';
import { FileUploadProof } from '@/components/ui/FileUploadProof';
import { CATEGORY_LABELS } from './shared';

interface FormState {
  year: number;
  category: ProgramKerjaCategory;
  sequence: number;
  name: string;
  plan: string;
  realization: string;
  planTarget: number;
  progress: number;
  status: ProgramStatus;
  notes: string;
  deadline: string;
  picId: string;
  evidenceUrl: string;
  evidenceName: string;
  evidenceMime: string;
  evidenceSize?: number;
  driveFileId: string;
  driveWebViewLink: string;
  storageProvider: string;
  storagePath: string;
}

const EMPTY_FORM: FormState = {
  year: new Date().getFullYear(), category: 'PENGADAAN', sequence: 1, name: '', plan: '', realization: '',
  planTarget: 100, progress: 0, status: 'PLAN', notes: '', deadline: '', picId: '', evidenceUrl: '',
  evidenceName: '', evidenceMime: '', evidenceSize: undefined, driveFileId: '', driveWebViewLink: '',
  storageProvider: '', storagePath: '',
};

interface ProgramKerjaFormModalProps {
  users: { id: string; name: string; username: string; position: string | null }[];
  program: ProgramKerjaDTO | null;
  onClose: () => void;
  onSaved: () => void;
}

const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

export function ProgramKerjaFormModal({ program, users, onClose, onSaved }: ProgramKerjaFormModalProps) {
  const [form, setForm] = useState<FormState>(program ? {
    year: program.year, category: program.category, sequence: program.sequence, name: program.name,
    plan: program.plan ?? '', realization: program.realization ?? '', planTarget: program.planTarget,
    progress: program.progress, status: program.status, notes: program.notes ?? '', deadline: program.deadline?.slice(0, 10) ?? '',
    picId: program.pic?.id ?? '', evidenceUrl: program.evidenceUrl ?? '', evidenceName: program.evidenceName ?? '',
    evidenceMime: program.evidenceMime ?? '', evidenceSize: program.evidenceSize ?? undefined,
    driveFileId: program.driveFileId ?? '', driveWebViewLink: program.driveWebViewLink ?? '',
    storageProvider: program.storageProvider ?? '', storagePath: program.storagePath ?? '',
  } : EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [periodYear, setPeriodYear] = useState(program?.year ?? new Date().getFullYear());
  const [periodMonth, setPeriodMonth] = useState(new Date().getMonth() + 1);
  const [monthlyPlan, setMonthlyPlan] = useState<number | ''>(program?.monthlyRealizations.find((item) => item.year === (program?.year ?? 0) && item.month === new Date().getMonth() + 1)?.plan ?? '');
  const [annualTarget, setAnnualTarget] = useState<number | ''>(program?.annualPlans.find((item) => item.year === (program?.year ?? 0))?.target ?? '');
  const [monthlyRealization, setMonthlyRealization] = useState(program?.monthlyRealizations.find((item) => item.year === (program?.year ?? 0) && item.month === new Date().getMonth() + 1)?.realization ?? 0);
  const [monthlyDescription, setMonthlyDescription] = useState(program?.monthlyRealizations.find((item) => item.year === (program?.year ?? 0) && item.month === new Date().getMonth() + 1)?.description ?? '');

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function loadPeriod(year: number, month: number) {
    setPeriodYear(year);
    setPeriodMonth(month);
    const period = program?.monthlyRealizations.find((item) => item.year === year && item.month === month);
    setMonthlyPlan(period?.plan ?? '');
    setMonthlyRealization(period?.realization ?? 0);
    setMonthlyDescription(period?.description ?? '');
    setAnnualTarget(program?.annualPlans.find((item) => item.year === year)?.target ?? '');
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      ...form,
      plan: form.plan || undefined,
      realization: form.realization || undefined,
      notes: form.notes || undefined,
      deadline: form.deadline || null,
      picId: form.picId || undefined,
    };
    try {
      const result = program
        ? await updateProgramKerjaAction({ ...payload, id: program.id })
        : await createProgramKerjaAction(payload);
      if (!result.success) {
        setError(result.error);
        return;
      }
      toast.success(program ? 'Data program berhasil diperbarui.' : 'Data program berhasil disimpan.');
      onSaved();
    } catch (caught) {
      console.error('[ProgramKerjaFormModal] simpan gagal:', caught);
      setError('Gagal menyimpan perubahan. Coba lagi. Jika berlanjut, hubungi administrator.');
    } finally {
      setSaving(false);
    }
  }

  async function saveMonthly() {
    if (!program) return;
    setSaving(true);
    setError(null);
    try {
      const result = await saveProgramKerjaMonthlyAction({
        programId: program.id, year: periodYear, month: periodMonth,
        plan: monthlyPlan === '' ? null : monthlyPlan,
        annualTarget: annualTarget === '' ? null : annualTarget,
        realization: monthlyRealization, description: monthlyDescription,
      });
      if (!result.success) {
        setError(result.error);
        return;
      }
      toast.success('Realisasi bulanan berhasil disimpan.');
      onSaved();
    } catch (caught) {
      console.error('[ProgramKerjaFormModal] realisasi bulanan gagal:', caught);
      setError('Gagal menyimpan realisasi bulanan. Coba lagi.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} size="lg" eyebrow={program ? 'Perbarui Data' : 'Program Baru'} title={program ? program.name : 'Tambah Program Kerja'}
      footer={<div className="flex items-center justify-end gap-2">
        <button type="button" onClick={onClose} className="cursor-pointer rounded-lg border border-[#CBD7E6] px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
        <button type="submit" form="program-kerja-form" disabled={saving || uploading} className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#123B6D] px-4 py-2 text-xs font-bold text-white hover:bg-[#0F315A] disabled:opacity-60">
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{program ? 'Simpan Perubahan' : 'Tambah Program'}
        </button>
      </div>}>
      <form id="program-kerja-form" onSubmit={handleSubmit} className="space-y-4 pr-1">
        {program && <section className="space-y-3 rounded-xl border border-[#DCE5EF] bg-[#FBFDFE] p-3">
          <h3 className="text-[10px] font-black uppercase tracking-wide text-slate-500">Realisasi Bulanan</h3>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-[10px] font-bold uppercase text-slate-500">Tahun<select className="field mt-1 w-full" value={periodYear} onChange={(e) => loadPeriod(Number(e.target.value), periodMonth)}>{Array.from(new Set([...Array.from({ length: 7 }, (_, index) => program.year - 3 + index), ...program.annualPlans.map((item) => item.year), ...program.monthlyRealizations.map((item) => item.year)])).sort((a, b) => a - b).map((year) => <option key={year} value={year}>{year}</option>)}</select></label>
            <label className="text-[10px] font-bold uppercase text-slate-500">Bulan Realisasi<select className="field mt-1 w-full" value={periodMonth} onChange={(e) => loadPeriod(periodYear, Number(e.target.value))}>{MONTH_NAMES.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}</select></label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="text-[10px] font-bold uppercase text-slate-500">Plan Bulanan<input className="field mt-1 w-full" type="number" min={0} value={monthlyPlan} onChange={(e) => setMonthlyPlan(e.target.value === '' ? '' : Number(e.target.value))} /></label>
            <label className="text-[10px] font-bold uppercase text-slate-500">Target Tahunan<input className="field mt-1 w-full" type="number" min={0} value={annualTarget} onChange={(e) => setAnnualTarget(e.target.value === '' ? '' : Number(e.target.value))} /></label>
            <label className="text-[10px] font-bold uppercase text-slate-500">Realisasi<input className="field mt-1 w-full" type="number" min={0} value={monthlyRealization} onChange={(e) => setMonthlyRealization(Number(e.target.value))} /></label>
          </div>
          <label className="block text-[10px] font-bold uppercase text-slate-500">Deskripsi Realisasi<textarea className="field mt-1 w-full" rows={2} value={monthlyDescription} onChange={(e) => setMonthlyDescription(e.target.value)} /></label>
          <button type="button" onClick={saveMonthly} disabled={saving} className="rounded-lg bg-[#123B6D] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">Simpan Periode</button>
        </section>}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Tahun<input type="number" className="field mt-1 w-full" value={form.year} min={2020} max={2100} onChange={(e) => set('year', Number(e.target.value))} required /></label>
          <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500">No. Urut<input type="number" className="field mt-1 w-full" value={form.sequence} min={1} max={999} onChange={(e) => set('sequence', Number(e.target.value))} required /></label>
          <label className="col-span-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">Kategori<select className="field mt-1 w-full" value={form.category} onChange={(e) => set('category', e.target.value as ProgramKerjaCategory)}>{Object.entries(CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Status<select className="field mt-1 w-full" value={form.status} onChange={(e) => set('status', e.target.value as ProgramStatus)}><option value="PLAN">Rencana</option><option value="ON_PROGRESS">Dalam Proses</option><option value="REALISASI">Terealisasi</option><option value="BELUM_TEREALISASI">Belum Terealisasi</option></select></label>
          <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Target (%)<input type="number" className="field mt-1 w-full" min={0} max={100} value={form.planTarget} onChange={(e) => set('planTarget', Number(e.target.value))} required /></label>
          <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Progress (%)<input type="number" className="field mt-1 w-full" min={0} max={100} value={form.progress} onChange={(e) => set('progress', Number(e.target.value))} required /></label>
        </div>
        <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">Nama Program<input type="text" className="field mt-1 w-full" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Nama Program Kerja" required minLength={3} /></label>
        <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">Deadline<input type="date" className="field mt-1 w-full" value={form.deadline} onChange={(e) => set('deadline', e.target.value)} /></label>
        <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">PIC<select className="field mt-1 w-full" value={form.picId} onChange={(e) => set('picId', e.target.value)} aria-label="PIC Program Kerja"><option value="">Belum ditentukan</option>{users.map((user) => <option key={user.id} value={user.id}>{user.name}{user.position ? ` — ${user.position}` : ''} ({user.username})</option>)}</select></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">Plan (P)<input type="text" className="field mt-1 w-full" value={form.plan} onChange={(e) => set('plan', e.target.value)} placeholder="Deskripsi rencana (opsional)" /></label>
          <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">Realisasi (R)<input type="text" className="field mt-1 w-full" value={form.realization} onChange={(e) => set('realization', e.target.value)} placeholder="Deskripsi realisasi (opsional)" /></label>
        </div>
        {!program && <p className="rounded-xl border border-[#DCE5EF] bg-slate-50/60 px-3 py-2.5 text-[10.5px] text-slate-500">Realisasi bulanan dapat diinput setelah program dibuat.</p>}
        {program && program.tasks.length > 0 && <div className="rounded-xl border border-[#DCE5EF] bg-slate-50/70 p-3">
          <div className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-wide text-slate-500"><CheckSquare className="h-3.5 w-3.5 text-[#0066B3]" /> Checklist tersedia</div>
          <div className="space-y-1.5">{program.tasks.map((task) => <div key={task.id} className="flex items-center gap-2 text-[11px] text-slate-600"><span className={`h-1.5 w-1.5 rounded-full ${task.isDone ? 'bg-emerald-500' : 'bg-slate-300'}`} />{task.label}</div>)}</div>
        </div>}
        <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">Keterangan {form.status === 'BELUM_TEREALISASI' && <span className="text-[#DC2626]">(wajib — alasan tidak terealisasi)</span>}<textarea className="field mt-1 w-full" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="cth. Kegiatan belum dapat dilaksanakan karena perubahan jadwal operasional." /></label>
        <FileUploadProof label="Bukti / Evidence (wajib saat progress>0 atau status REALISASI/ON_PROGRESS)" folderCategory="PROGRAM_KERJA" subCategory={form.name.trim() || form.category} descriptiveName={form.name.trim() || form.category}
          onUploadStateChange={setUploading} required={form.progress > 0 || form.status === 'REALISASI' || form.status === 'ON_PROGRESS'}
          initialValue={form.driveFileId || form.driveWebViewLink ? { attachmentUrl: form.driveWebViewLink || undefined, attachmentName: form.evidenceName || 'Berkas Bukti', driveFileId: form.driveFileId || undefined, driveWebViewLink: form.driveWebViewLink || undefined } : undefined}
          onFileUploaded={(meta) => setForm((current) => meta ? {
            ...current, evidenceUrl: meta.attachmentUrl, evidenceName: meta.attachmentName, evidenceMime: meta.attachmentMime || '',
            evidenceSize: meta.attachmentSize, driveFileId: meta.driveFileId || '', driveWebViewLink: meta.driveWebViewLink || '',
            storageProvider: meta.storageProvider || '', storagePath: meta.storagePath || '',
          } : { ...current, evidenceUrl: '', evidenceName: '', evidenceMime: '', evidenceSize: undefined, driveFileId: '', driveWebViewLink: '', storageProvider: '', storagePath: '' })} />
        {program && <p className="text-[10px] text-slate-400">Terakhir diperbarui: {new Date(program.updatedAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
        {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-[#DC2626]">{error}</div>}
      </form>
    </Modal>
  );
}
