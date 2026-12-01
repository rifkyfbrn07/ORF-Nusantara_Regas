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
  year: new Date().getFullYear(),
  category: 'PENGADAAN',
  sequence: 1,
  name: '',
  plan: '',
  realization: '',
  planTarget: 100,
  progress: 0,
  status: 'PLAN',
  notes: '',
  deadline: '',
picId: '',
  evidenceUrl: '',
  evidenceName: '',
  evidenceMime: '',
  evidenceSize: undefined,
  driveFileId: '',
  driveWebViewLink: '',
  storageProvider: '',
  storagePath: '',
};

interface ProgramKerjaFormModalProps {
users: { id: string; name: string; username: string; position: string | null }[];
  program: ProgramKerjaDTO | null;
  onClose: () => void;
  onSaved: () => void;
}

export function ProgramKerjaFormModal({ program, users, onClose, onSaved }: ProgramKerjaFormModalProps) {
  const [form, setForm] = useState<FormState>(
    program
      ? {
          year: program.year,
          category: program.category,
          sequence: program.sequence,
          name: program.name,
          plan: program.plan ?? '',
          realization: program.realization ?? '',
          planTarget: program.planTarget,
          progress: program.progress,
          status: program.status,
          notes: program.notes ?? '',
          deadline: program.deadline?.slice(0, 10) ?? '',
          picId: program.pic?.id ?? '',
          evidenceUrl: program.evidenceUrl ?? '',
          evidenceName: program.evidenceName ?? '',
          evidenceMime: program.evidenceMime ?? '',
          evidenceSize: program.evidenceSize ?? undefined,
          driveFileId: program.driveFileId ?? '',
          driveWebViewLink: program.driveWebViewLink ?? '',
          storageProvider: program.storageProvider ?? '',
          storagePath: program.storagePath ?? ''
        }
      : EMPTY_FORM
  );
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
      toast.success(isCreate ? 'Data program berhasil disimpan.' : 'Data program berhasil diperbarui.');
      onSaved();
    } catch (error) {
      // Jangan pernah menelan error ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â tampilkan pesan yang jelas & log untuk debugging.
      console.error('[ProgramKerjaFormModal] simpan gagal:', error);
      setError('Gagal menyimpan perubahan. Coba lagi ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â jika berlanjut, hubungi administrator.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      eyebrow={program ? 'Perbarui Data' : 'Program Baru'}
      title={program ? program.name : 'Tambah Program Kerja'}
      footer={
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="cursor-pointer rounded-lg border border-[#CBD7E6] px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
          <button type="submit" form="program-kerja-form" disabled={saving || uploading} className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#123B6D] px-4 py-2 text-xs font-bold text-white hover:bg-[#0F315A] disabled:opacity-60">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {program ? 'Simpan Perubahan' : 'Tambah Program'}
          </button>
        </div>
      }
    >
      <form id="program-kerja-form" onSubmit={handleSubmit} className="space-y-4 pr-1">
        {program && <section className="space-y-3 rounded-xl border border-[#DCE5EF] bg-[#FBFDFE] p-3">
          <h3 className="text-[10px] font-black uppercase tracking-wide text-slate-500">Realisasi Bulanan</h3>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-[10px] font-bold uppercase text-slate-500">Tahun<select className="field mt-1 w-full" value={periodYear} onChange={(e) => loadPeriod(Number(e.target.value), periodMonth)}>{Array.from({ length: 7 }, (_, i) => periodYear - 3 + i).map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
            <label className="text-[10px] font-bold uppercase text-slate-500">Bulan Realisasi<select className="field mt-1 w-full" value={periodMonth} onChange={(e) => loadPeriod(periodYear, Number(e.target.value))}>{['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'].map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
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
          <div>
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Tahun</label>
            <input type="number" className="field w-full" value={form.year} min={2020} max={2100} onChange={(e) => set('year', Number(e.target.value))} required />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">No. Urut</label>
            <input type="number" className="field w-full" value={form.sequence} min={1} max={999} onChange={(e) => set('sequence', Number(e.target.value))} required />
          </div>
          <div className="col-span-2">
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Kategori</label>
            <select className="field w-full" value={form.category} onChange={(e) => set('category', e.target.value as ProgramKerjaCategory)}>
              {Object.entries(CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Nama Program</label>
          <input type="text" className="field w-full" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Nama Program Kerja" required minLength={3} />
        </div>

        <div>
          <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Deadline</label>
          <input type="date" className="field w-full" value={form.deadline} onChange={(e) => set('deadline', e.target.value)} />
        </div>
<div>
          <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">PIC</label>
          <select
            className="field w-full"
            value={form.picId}
            onChange={(e) => set('picId', e.target.value)}
            aria-label="PIC Program Kerja"
          >
            <option value="">Belum ditentukan</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}{u.position ? ` ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â ${u.position}` : ''} ({u.username})
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Plan (P)</label>
            <input type="text" className="field w-full" value={form.plan} onChange={(e) => set('plan', e.target.value)} placeholder="Deskripsi rencana (opsional)" />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Realisasi (R)</label>
            <input type="text" className="field w-full" value={form.realization} onChange={(e) => set('realization', e.target.value)} placeholder="Deskripsi realisasi (opsional)" />
          </div>
        </div>

        {!program && <div className="rounded-xl border border-[#DCE5EF] bg-slate-50/60 px-3 py-2.5 text-[10.5px] text-slate-500">Realisasi bulanan dapat diinput setelah program dibuat.</div>}\n\n        {program && program.tasks.length > 0 && (
          <div className="rounded-xl border border-[#DCE5EF] bg-slate-50/70 p-3">
            <div className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-wide text-slate-500">
              <CheckSquare className="h-3.5 w-3.5 text-[#0066B3]" /> Checklist tersedia
            </div>
            <div className="space-y-1.5">
              {program.tasks.map((task) => <div key={task.id} className="flex items-center gap-2 text-[11px] text-slate-600"><span className={`h-1.5 w-1.5 rounded-full ${task.isDone ? 'bg-emerald-500' : 'bg-slate-300'}`} />{task.label}</div>)}
            </div>
          </div>
        )}

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">
            Keterangan {form.status === 'BELUM_TEREALISASI' && <span className="text-[#DC2626]">(wajib ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â alasan tidak terealisasi)</span>}
          </label>
          <textarea
            className="field w-full"
            rows={2}
            value={form.notes}
            onChange={(e) => set('notes', e.target.value)}
            placeholder="cth. Kegiatan belum dapat dilaksanakan karena perubahan jadwal operasional."
          />
        </div>

        <FileUploadProof
          label="Bukti / Evidence (wajib saat progress>0 atau status REALISASI/ON_PROGRESS)"
          folderCategory="PROGRAM_KERJA"
          subCategory={form.name?.trim() || form.category}
          descriptiveName={form.name?.trim() || form.category}
          onUploadStateChange={setUploading}
          required={form.progress > 0 || form.status === 'REALISASI' || form.status === 'ON_PROGRESS'}
          initialValue={
            form.driveFileId || form.driveWebViewLink
              ? {
                  attachmentUrl: form.driveWebViewLink || undefined,
                  attachmentName: form.evidenceName || 'Berkas Bukti',
                  driveFileId: form.driveFileId || undefined,
                  driveWebViewLink: form.driveWebViewLink || undefined,
                }
              : undefined
          }
          onFileUploaded={(meta) => {
            if (meta) {
              setForm((f) => ({
                ...f,
                evidenceUrl: meta.attachmentUrl,
                evidenceName: meta.attachmentName,
                evidenceMime: meta.attachmentMime || '',
                evidenceSize: meta.attachmentSize,
                driveFileId: meta.driveFileId || '',
                driveWebViewLink: meta.driveWebViewLink || '',
                storageProvider: meta.storageProvider || '',
                storagePath: meta.storagePath || ''
              }));
            } else {
              setForm((f) => ({
                ...f,
                evidenceUrl: '',
                evidenceName: '',
                evidenceMime: '',
                evidenceSize: undefined,
                driveFileId: '',
                driveWebViewLink: '',
                storageProvider: '',
                storagePath: '',
              }));
            }
          }}
        />

        {program && <p className="text-[10px] text-slate-400">Terakhir diperbarui: {new Date(program.updatedAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</p>}

        {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-[#DC2626]">{error}</div>}
      </form>
    </Modal>
  );
}
