'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarPlus, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { bulkAddSchedulesAction } from '@/server/actions/scheduleBulkActions';
import { WORK_PATTERNS, generatePatternShifts, patternShiftLabel } from '@/lib/schedule/workPatterns';

interface Option {
  id: string;
  label: string;
}

interface ScheduleBulkAddModalProps {
  open: boolean;
  onClose: () => void;
  operators: Option[];
  shifts: Option[];
  locations: Option[];
}

const WEEKDAY_OPTIONS = [
  { value: 1, label: 'Sen' },
  { value: 2, label: 'Sel' },
  { value: 3, label: 'Rab' },
  { value: 4, label: 'Kam' },
  { value: 5, label: 'Jum' },
  { value: 6, label: 'Sab' },
  { value: 0, label: 'Min' },
];

export function ScheduleBulkAddModal({ open, onClose, operators, shifts, locations }: ScheduleBulkAddModalProps) {
  const router = useRouter();
  const [mode, setMode] = useState<'SINGLE_SHIFT' | 'PATTERN'>('PATTERN');
  const [operatorIds, setOperatorIds] = useState<string[]>([]);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [shiftId, setShiftId] = useState('');
  const [patternKey, setPatternKey] = useState<'REGULAR' | 'FIELD'>('REGULAR');
  const [patternOffsets, setPatternOffsets] = useState<Record<string, number>>({});
  const [previewedSignature, setPreviewedSignature] = useState<string | null>(null);
  const [locationId, setLocationId] = useState(locations[0]?.id || '');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const pattern = WORK_PATTERNS[patternKey];
  const selectedOperators = operators.filter((operator) => operatorIds.includes(operator.id));
  const currentSignature = JSON.stringify({ operatorIds, startDate, endDate, mode, patternKey, patternOffsets, shiftId, locationId, notes, weekdays });
  const previewIsCurrent = previewedSignature === currentSignature;
  const preview = useMemo(() => {
    if (!startDate || !endDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) return [];
    const start = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T00:00:00.000Z`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
    const dayCount = Math.min(24, Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1);
    return Array.from({ length: dayCount }, (_, index) => {
      const date = new Date(start);
      date.setUTCDate(date.getUTCDate() + index);
      return date.toISOString().slice(0, 10);
    });
  }, [startDate, endDate]);

  function toggleOperator(id: string) {
    setOperatorIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (operatorIds.length === 0) {
      setError('Pilih minimal satu operator.');
      return;
    }
    if (!startDate || !endDate || startDate > endDate) {
      setError('Rentang tanggal tidak valid.');
      return;
    }
    if (mode === 'PATTERN' && !previewIsCurrent) {
      setPreviewedSignature(currentSignature);
      return;
    }
    setLoading(true);
    try {
      const res = await bulkAddSchedulesAction({
        operatorIds,
        startDate,
        endDate,
        locationId,
        mode,
        shiftId: mode === 'SINGLE_SHIFT' ? shiftId : undefined,
        patternKey: mode === 'PATTERN' ? patternKey : undefined,
        patternOffsets: mode === 'PATTERN' ? Object.fromEntries(operatorIds.map((id) => [id, patternOffsets[id] ?? 0])) : undefined,
        weekdays: mode === 'SINGLE_SHIFT' ? weekdays : undefined,
        notes: notes.trim() || undefined,
      });
      if (!res.success) {
        setError(res.error);
        return;
      }
      setSuccessMsg(`Berhasil: ${res.result.created} jadwal baru dibuat, ${res.result.updated} diperbarui.`);
      setPreviewedSignature(null);
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      eyebrow="BULK SCHEDULE"
      title="Tambah Banyak Jadwal"
      footer={
        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold rounded-lg border border-[#CBD7E6] text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            Tutup
          </button>
          <button
            type="submit"
            form="bulk-schedule-form"
            disabled={loading}
            className="px-4 py-2 text-xs font-bold rounded-lg bg-[#123B6D] text-white hover:bg-[#0F315A] disabled:opacity-60 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {mode === 'PATTERN' && !previewIsCurrent ? 'Tampilkan Preview' : 'Generate Jadwal'}
          </button>
        </div>
      }
    >
      <form id="bulk-schedule-form" onSubmit={handleSubmit} className="space-y-4">
        {/* Mode */}
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { key: 'PATTERN', label: 'Work Pattern', desc: 'Pola kerja otomatis' },
              { key: 'SINGLE_SHIFT', label: 'Shift Sama', desc: 'Semua hari satu shift' },
            ] as const
          ).map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setMode(m.key)}
              className={`text-left px-3 py-2.5 rounded-xl border transition cursor-pointer ${
                mode === m.key
                  ? 'border-[#0066B3] bg-[#EAF4FC] ring-1 ring-[#0066B3]/30'
                  : 'border-[#E2E8F0] hover:border-slate-300'
              }`}
            >
              <div className="text-xs font-black text-[#0B3568]">{m.label}</div>
              <div className="text-[10px] font-semibold text-slate-400">{m.desc}</div>
            </button>
          ))}
        </div>

        {/* Operator multi-select */}
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">
            Operator ({operatorIds.length} dipilih)
          </label>
          <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-2.5 rounded-xl border border-[#E2E8F0] bg-[#FBFDFE]">
            {operators.map((op) => (
              <button
                key={op.id}
                type="button"
                onClick={() => toggleOperator(op.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                  operatorIds.includes(op.id)
                    ? 'bg-[#0066B3] text-white border-[#0066B3]'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                }`}
              >
                {op.label}
              </button>
            ))}
            {operators.length === 0 && (
              <span className="text-[11px] text-slate-400">Tidak ada operator.</span>
            )}
          </div>
        </div>

        {/* Date range */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">Tanggal Mulai</label>
            <input type="date" className="field w-full" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">Tanggal Selesai</label>
            <input type="date" className="field w-full" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
          </div>
        </div>

        {mode === 'SINGLE_SHIFT' ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">Shift</label>
                <select className="field w-full" value={shiftId} onChange={(e) => setShiftId(e.target.value)} required>
                  <option value="">Pilih shift...</option>
                  {shifts.map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">Lokasi</label>
                <select className="field w-full" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>{l.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">
                Hari yang dijadwalkan (kosongkan = semua hari)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_OPTIONS.map((d) => (
                  <button
                    key={d.value}
                    type="button"
                    onClick={() =>
                      setWeekdays((prev) =>
                        prev.includes(d.value) ? prev.filter((x) => x !== d.value) : [...prev, d.value]
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      weekdays.includes(d.value)
                        ? 'bg-[#123B6D] text-white border-[#123B6D]'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">Work Pattern</label>
                <select
                  className="field w-full"
                  value={patternKey}
                  onChange={(e) => {
                    setPatternKey(e.target.value as 'REGULAR' | 'FIELD');
                    setPreviewedSignature(null);
                  }}
                >
                  <option value="REGULAR">{WORK_PATTERNS.REGULAR.label}</option>
                  <option value="FIELD">{WORK_PATTERNS.FIELD.label}</option>
                </select>
                <p className="text-[10px] text-slate-400 font-medium mt-1">{pattern.description}</p>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                  Titik Awal Siklus per Operator (offset)
                </label>
                <div className="space-y-2 max-h-40 overflow-y-auto">
                  {selectedOperators.map((operator) => (
                    <div key={operator.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2">
                      <span className="truncate text-[11px] font-semibold text-slate-700">{operator.label}</span>
                      <select
                        className="field w-40 shrink-0"
                        value={patternOffsets[operator.id] ?? 0}
                        onChange={(e) => setPatternOffsets((prev) => ({ ...prev, [operator.id]: Number(e.target.value) }))}
                      >
                        {pattern.cycle.map((shift, index) => (
                          <option key={index} value={index}>{index + 1}. {patternShiftLabel(shift)}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                  {selectedOperators.length === 0 && <p className="text-[10px] text-slate-400">Pilih operator untuk mengatur offset.</p>}
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-[#B8D7F0] bg-[#F5FAFE] p-3">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-[#123B6D]">
                {previewIsCurrent ? 'Preview 24 Hari Pertama' : 'Preview Sebelum Simpan'}
              </p>
              {selectedOperators.length === 0 || !startDate ? (
                <p className="text-[11px] text-slate-500">Pilih operator dan tanggal mulai untuk melihat preview.</p>
              ) : (
                <div className="max-h-56 space-y-2 overflow-y-auto">
                  {selectedOperators.map((operator) => {
                    const shifts = generatePatternShifts(pattern, preview.length, patternOffsets[operator.id] ?? 0);
                    return (
                      <div key={operator.id}>
                        <p className="mb-1 text-[10px] font-bold text-slate-700">{operator.label}</p>
                        <div className="grid grid-cols-4 gap-1 sm:grid-cols-6">
                          {preview.map((date, index) => (
                            <div key={date} className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-center">
                              <div className="text-[9px] text-slate-400">{date.slice(5)}</div>
                              <div className="text-[10px] font-black text-[#123B6D]">{patternShiftLabel(shifts[index])}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {previewIsCurrent && <p className="mt-2 text-[10px] font-semibold text-emerald-700">Preview ini siap disimpan. Perubahan input akan meminta preview ulang.</p>}
            </div>
          </>
        )}

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">Catatan (opsional)</label>
          <input type="text" className="field w-full" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="cth. Generated roster batch #1" />
        </div>

        {error && (
          <div className="flex items-start gap-2 text-xs font-semibold text-[#DC2626] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
          </div>
        )}
        {successMsg && (
          <div className="flex items-start gap-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> {successMsg}
          </div>
        )}
      </form>
    </Modal>
  );
}

export function BulkAddButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 px-3 py-2 text-[11px] font-bold rounded-lg border border-[#0066B3] text-[#0066B3] hover:bg-[#EAF4FC] cursor-pointer whitespace-nowrap"
    >
      <CalendarPlus className="h-3.5 w-3.5" /> Tambah Banyak Jadwal
    </button>
  );
}
