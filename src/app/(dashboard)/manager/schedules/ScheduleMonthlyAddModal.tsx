'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CalendarDays, Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { saveMonthlyScheduleAction } from '@/server/actions/scheduleBulkActions';

type MonthlyShift = 'PAGI' | 'MALAM' | 'LIBUR' | 'OFF';
type Team = 'A' | 'B' | 'C';
interface OperatorOption { id: string; name: string; employeeId: string; team: string | null }

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const SHIFT_STYLES: Record<MonthlyShift, string> = {
  PAGI: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  MALAM: 'border-blue-900 bg-[#0F315A] text-white',
  LIBUR: 'border-red-200 bg-red-50 text-red-700',
  OFF: 'border-slate-300 bg-slate-100 text-slate-700',
};

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function ScheduleMonthlyAddModal({ open, onClose, operators, today }: {
  open: boolean;
  onClose: () => void;
  operators: OperatorOption[];
  today: string;
}) {
  const router = useRouter();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [team, setTeam] = useState<Team | ''>('');
  const [operatorId, setOperatorId] = useState('');
  const [dailyShifts, setDailyShifts] = useState<(MonthlyShift | '')[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dateList = useMemo(() => Array.from({ length: daysInMonth(year, month) }, (_, index) =>
    `${year}-${String(month).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}`
  ), [year, month]);
  const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const teamOptions = useMemo(() => ['A', 'B', 'C'], []);
  const chosenOperator = operators.find((operator) => operator.id === operatorId);

  useEffect(() => {
    if (open) {
      setYear(Number(today.slice(0, 4)));
      setMonth(Number(today.slice(5, 7)));
      setTeam('');
      setOperatorId('');
      setDailyShifts(Array(daysInMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)))).fill(''));
      setError(null);
    }
  }, [open, today]);

  function changePeriod(nextYear: number, nextMonth: number) {
    setYear(nextYear);
    setMonth(nextMonth);
    setDailyShifts(Array(daysInMonth(nextYear, nextMonth)).fill(''));
    setError(null);
  }

  function setAll(status: MonthlyShift) {
    if (!team && status !== 'OFF') {
      setError('Tanpa Tim hanya dapat disimpan dengan status OFF.');
      return;
    }
    setDailyShifts(dateList.map(() => status));
    setError(null);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!operatorId) return setError('Pilih operator.');
    if (dailyShifts.length !== dateList.length || dailyShifts.some((shift) => !shift)) return setError('Pilih status untuk setiap tanggal bulan ini.');
    if (new Set(dateList).size !== dateList.length) return setError('Ada tanggal duplikat pada jadwal.');
    if (!team && dailyShifts.some((shift) => shift !== 'OFF')) return setError('Operator Tanpa Tim harus berstatus OFF pada seluruh tanggal.');

    setBusy(true);
    try {
      const payload = {
        year, month, team: team || null, operatorId,
        shifts: dateList.map((date, index) => ({ date, status: dailyShifts[index] as MonthlyShift })),
      };
      let result = await saveMonthlyScheduleAction(payload);
      if (!result.success) return setError(result.error);
      if (result.needsConfirmation) {
        const confirmed = window.confirm(
          `Sudah ada ${result.existingTeamCount} jadwal untuk Tim ${team || 'Tanpa Tim'} dan ${result.existingOperatorCount} jadwal milik ${chosenOperator?.name} pada ${MONTHS[month - 1]} ${year}. Lanjutkan memperbarui seluruh tanggal operator ini? Operator lain dan bulan lain tetap tersimpan.`
        );
        if (!confirmed) return;
        result = await saveMonthlyScheduleAction({ ...payload, confirmExisting: true });
        if (!result.success) return setError(result.error);
      }
      if (result.success && !result.needsConfirmation) {
        router.refresh();
        onClose();
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Gagal menyimpan jadwal bulanan.');
    } finally {
      setBusy(false);
    }
  }

  return <Modal open={open} onClose={() => !busy && onClose()} size="xl" eyebrow="ROSTER BULANAN" title="Tambah Jadwal Bulanan" footer={
    <div className="flex items-center justify-end gap-2">
      <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 disabled:opacity-50">Batal</button>
      <button type="submit" form="monthly-roster-form" disabled={busy || dailyShifts.length !== dateList.length || dailyShifts.some((shift) => !shift)} className="inline-flex items-center gap-2 rounded-lg bg-[#0066B3] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />} Simpan Jadwal Bulanan
      </button>
    </div>
  }>
    <form id="monthly-roster-form" onSubmit={submit} className="space-y-4">
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">{error}</div>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-[11px] font-bold text-slate-600">Bulan
          <select className="field mt-1 w-full" value={month} onChange={(event) => changePeriod(year, Number(event.target.value))}>{MONTHS.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}</select>
        </label>
        <label className="text-[11px] font-bold text-slate-600">Tahun
          <select className="field mt-1 w-full" value={year} onChange={(event) => changePeriod(Number(event.target.value), month)}>{Array.from({ length: 16 }, (_, index) => 2020 + index).map((value) => <option key={value}>{value}</option>)}</select>
        </label>
        <label className="text-[11px] font-bold text-slate-600">Tim
          <select className="field mt-1 w-full" value={team} onChange={(event) => { setTeam(event.target.value as Team | ''); setError(null); }}><option value="">Tanpa Tim</option>{teamOptions.map((value) => <option key={value} value={value}>Tim {value}</option>)}</select>
        </label>
        <label className="text-[11px] font-bold text-slate-600">Operator
          <select className="field mt-1 w-full" value={operatorId} onChange={(event) => {
            const selected = operators.find((operator) => operator.id === event.target.value);
            setOperatorId(event.target.value);
            if (!team && selected?.team && teamOptions.includes(selected.team)) setTeam(selected.team as Team);
          }} required><option value="">Pilih operator...</option>{operators.map((operator) => <option key={operator.id} value={operator.id}>{operator.name} ({operator.employeeId}) — Tim {operator.team || 'belum ditetapkan'}</option>)}</select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="text-xs font-black text-[#0B3568]">Pilih status per tanggal · {MONTHS[month - 1]} {year} · {dateList.length} hari</div>
        <div className="flex flex-wrap gap-1.5">{(['PAGI', 'MALAM', 'LIBUR', 'OFF'] as MonthlyShift[]).map((status) => <button key={status} type="button" onClick={() => setAll(status)} className={`rounded-md border px-2 py-1 text-[10px] font-black ${SHIFT_STYLES[status]}`}>Semua {status}</button>)}</div>
      </div>

      <div className="grid grid-cols-7 gap-1.5">
        {WEEKDAYS.map((day) => <div key={day} className="py-1 text-center text-[10px] font-black uppercase text-slate-500">{day}</div>)}
        {Array.from({ length: firstWeekday }, (_, index) => <div key={`blank-${index}`} />)}
        {dateList.map((date, index) => {
          const status = dailyShifts[index];
          return <div key={date} className={`min-h-[82px] rounded-lg border p-1.5 ${status ? SHIFT_STYLES[status] : 'border-slate-200 bg-white'}`}>
            <div className="mb-1 text-[10px] font-black">{index + 1}</div>
            <select aria-label={`Status ${date}`} className="w-full rounded-md border border-current/20 bg-white/90 px-1 py-1 text-[9px] font-bold text-slate-700" value={status} onChange={(event) => setDailyShifts((current) => current.map((value, dayIndex) => dayIndex === index ? event.target.value as MonthlyShift : value))}>
              <option value="">Pilih…</option><option value="PAGI">PAGI</option><option value="MALAM">MALAM</option><option value="LIBUR">LIBUR</option><option value="OFF">OFF</option>
            </select>
          </div>;
        })}
      </div>

      {!team && <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Tanpa Tim berarti tidak ada penugasan. Semua tanggal harus berstatus OFF, bukan LIBUR rotasi.</div>}
      <p className="text-[10px] text-slate-500">PAGI = ORF_PAGI · MALAM = ORF_MALAM · LIBUR = libur rotasi · OFF = tanpa penugasan. Menyimpan hanya operator dan bulan ini; jadwal bulan lain tetap utuh.</p>
    </form>
  </Modal>;
}
