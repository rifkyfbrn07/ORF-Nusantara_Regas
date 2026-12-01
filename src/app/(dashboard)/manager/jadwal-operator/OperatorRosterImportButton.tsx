'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as XLSX from 'xlsx';
import { AlertTriangle, FileUp, LoaderCircle, Upload } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import {
  importOperatorRosterAction,
  previewOperatorRosterImportAction,
  type OperatorRosterImportRecord,
} from '@/server/actions/operatorRosterImportActions';

const STANDARD_SHEETS = ['Jan-Feb', 'Mei-Juni', 'Sptm-Oktbr', 'Nov-Des'] as const;
const PAIRS = [
  { first: 'Mar-Apr', second: 'Mar-Apr (2)' },
  { first: 'Juli-Ags', second: 'Juli-Ags (2)' },
] as const;
const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

type Workbook = XLSX.WorkBook;
type Preview = {
  total: number;
  standard: number;
  ta: number;
  rafi: number;
  mappedOperatorNames: number;
  rosterOnlyNames: string[];
  shifts: Record<string, number>;
  existingScheduleRows: number;
  newScheduleRows: number;
  scenarioRows: number;
};

function text(value: unknown) { return value === null || value === undefined ? '' : String(value).trim(); }

function dateFromSerial(value: unknown): string | null {
  if (typeof value !== 'number') return null;
  const parsed = XLSX.SSF.parse_date_code(value);
  if (!parsed || parsed.y !== 2026 || parsed.m < 1 || parsed.m > 12 || parsed.d < 1) return null;
  return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
}

function compareSheets(wb: Workbook, first: string, second: string) {
  const a = wb.Sheets[first], b = wb.Sheets[second];
  if (!a || !b) throw new Error(`Tab ${first} atau ${second} tidak ditemukan.`);
  const ra = XLSX.utils.decode_range(a['!ref'] ?? 'A1:A1');
  const rb = XLSX.utils.decode_range(b['!ref'] ?? 'A1:A1');
  const diffs: { cell: string; first: string; second: string }[] = [];
  for (let r = Math.min(ra.s.r, rb.s.r); r <= Math.max(ra.e.r, rb.e.r); r++) {
    for (let c = Math.min(ra.s.c, rb.s.c); c <= Math.max(ra.e.c, rb.e.c); c++) {
      const cell = XLSX.utils.encode_cell({ r, c });
      const av = text(a[cell]?.v), bv = text(b[cell]?.v);
      if (av !== bv) diffs.push({ cell, first: av || '(kosong)', second: bv || '(kosong)' });
    }
  }
  return { count: diffs.length, examples: diffs.slice(0, 20) };
}

function parseSheet(wb: Workbook, sourceTab: string, planKey: OperatorRosterImportRecord['planKey']): OperatorRosterImportRecord[] {
  const sheet = wb.Sheets[sourceTab];
  if (!sheet) throw new Error(`Tab ${sourceTab} tidak ditemukan.`);
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, raw: true });
  const records: OperatorRosterImportRecord[] = [];
  for (let headerRow = 0; headerRow < grid.length; headerRow++) {
    const header = grid[headerRow];
    if (text(header?.[0]).toUpperCase() !== 'TEAM' || text(header?.[1]).toLowerCase() !== 'nama operator') continue;
    const dateColumns: { index: number; date: string }[] = [];
    for (let c = 2; c < header.length; c++) {
      const date = dateFromSerial(header[c]);
      if (date) dateColumns.push({ index: c, date });
    }
    if (dateColumns.length === 0) throw new Error(`Header tanggal pada tab ${sourceTab} tidak ditemukan.`);
    let currentTeam: string | null = null;
    for (let rowIndex = headerRow + 2; rowIndex < grid.length; rowIndex++) {
      const row = grid[rowIndex];
      if (text(row?.[0]).toUpperCase() === 'TEAM') break;
      if (text(row?.[0]).toLowerCase() === 'ket:') break;
      const rowTeam = text(row?.[0]);
      if (rowTeam && rowTeam.toLowerCase() !== 'bulan:') currentTeam = rowTeam;
      const operatorName = text(row?.[1]);
      if (!operatorName) continue;
      const position = operatorName.match(/\(([^()]*)\)\s*\*?\s*$/)?.[1]?.trim() ?? null;
      for (const dateColumn of dateColumns) {
        const shiftCode = text(row?.[dateColumn.index]);
        if (!shiftCode) continue;
        records.push({
          planKey,
          sourceTab,
          sourceRow: rowIndex + 3,
          date: dateColumn.date,
          operatorName,
          team: currentTeam,
          position,
          shiftCode,
        });
      }
    }
  }
  if (records.length === 0) throw new Error(`Tidak ada sel jadwal pada tab ${sourceTab}.`);
  return records;
}

export function OperatorRosterImportButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [fileName, setFileName] = useState('');
  const [workbook, setWorkbook] = useState<Workbook | null>(null);
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [records, setRecords] = useState<OperatorRosterImportRecord[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const pairComparisons = useMemo(() => {
    if (!workbook) return [];
    return PAIRS.map((pair) => ({ ...pair, comparison: compareSheets(workbook, pair.first, pair.second) }));
  }, [workbook]);
  const choicesReady = PAIRS.every(({ first, second }) => {
    const comparison = pairComparisons.find((item) => item.first === first)?.comparison;
    return !comparison || comparison.count === 0 || selections[first] === first || selections[first] === second;
  });

  function reset() {
    setFileName(''); setWorkbook(null); setSelections({}); setRecords([]); setPreview(null); setErrors([]); setMessage('');
  }

  function close() { setOpen(false); reset(); }

  async function readFile(file: File) {
    reset();
    if (!/\.xlsx$/i.test(file.name)) { setErrors(['Pilih workbook .xlsx.']); return; }
    if (file.size > 15 * 1024 * 1024) { setErrors(['Ukuran workbook maksimal 15 MB.']); return; }
    setBusy(true);
    try {
      const parsed = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
      const required = [...STANDARD_SHEETS, ...PAIRS.flatMap((p) => [p.first, p.second]), 'TA 2026', 'Jadwal RAFI'];
      const missing = required.filter((name) => !parsed.Sheets[name]);
      if (missing.length) throw new Error(`Tab wajib tidak ditemukan: ${missing.join(', ')}.`);
      setWorkbook(parsed); setFileName(file.name);
      setSelections(Object.fromEntries(PAIRS.map(({ first }) => [first, first])));
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'Workbook tidak dapat dibaca.']);
    } finally { setBusy(false); }
  }

  async function handlePreview() {
    if (!workbook || !choicesReady) return;
    setBusy(true); setErrors([]); setPreview(null); setMessage('');
    try {
      const sheets = [
        ...STANDARD_SHEETS,
        ...PAIRS.map(({ first }) => selections[first]),
      ];
      const parsedRows = sheets.flatMap((name) => parseSheet(workbook, name, 'STANDARD'));
      parsedRows.push(...parseSheet(workbook, 'TA 2026', 'TA2026'));
      parsedRows.push(...parseSheet(workbook, 'Jadwal RAFI', 'RAFI'));
      setRecords(parsedRows);
      const result = await previewOperatorRosterImportAction(parsedRows);
      if (!result.success) { setErrors(result.errors); return; }
      setPreview(result);
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'Gagal menyusun pratinjau workbook.']);
    } finally { setBusy(false); }
  }

  async function handleImport() {
    if (!preview || records.length === 0) return;
    setBusy(true); setErrors([]); setMessage('');
    try {
      const result = await importOperatorRosterAction(records);
      if (!result.success) { setErrors(result.errors); return; }
      setMessage(`Import selesai. ${result.standardUpserted} jadwal reguler diproses dan ${result.scenarioUpserted} entri TA/RAFI disimpan. Jadwal historis yang tidak ada di file tetap tersimpan.`);
      router.refresh();
      setPreview(null);
      setRecords([]);
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'Import gagal.']);
    } finally { setBusy(false); }
  }

  return (
    <>
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-2 rounded-lg border border-[#BBDFF5] bg-white px-3 py-2 text-xs font-bold text-[#0B3568] hover:bg-[#F3F8FC]">
        <FileUp className="h-4 w-4" /> Impor workbook 2026
      </button>
      <Modal open={open} onClose={close} title="Impor jadwal operator 2026" eyebrow="PRATINJAU & VALIDASI" footer={(
        <div className="flex flex-wrap justify-end gap-2">
          <button onClick={close} disabled={busy} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600">Tutup</button>
          {workbook && !preview && <button onClick={handlePreview} disabled={busy || !choicesReady} className="inline-flex items-center gap-2 rounded-lg bg-[#0066B3] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{busy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />} Pratinjau data</button>}
          {preview && <button onClick={handleImport} disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-[#0F315A] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{busy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />} Impor jadwal yang dipilih</button>}
        </div>
      )}>
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-slate-600">Jadwal reguler akan memperbarui tanggal yang cocok tanpa menghapus jadwal historis. TA 2026 dan RAFI disimpan sebagai roster terpisah agar tidak menimpa jadwal operasional pada tanggal yang sama.</p>
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-[#9CB8D2] bg-[#F8FBFE] p-4 text-sm font-semibold text-[#0B3568]">
            <Upload className="h-5 w-5" />
            <span>{fileName || 'Pilih workbook Jadwal Operator 2026 (.xlsx)'}</span>
            <input type="file" accept=".xlsx" className="sr-only" onChange={(e) => e.currentTarget.files?.[0] && readFile(e.currentTarget.files[0])} />
          </label>
          {pairComparisons.map(({ first, second, comparison }) => (
            <section key={first} className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-black text-[#0F315A]">Perbedaan {first} dan {second}: {comparison.count} nilai</div>
                  <div className="mt-1 max-h-24 overflow-auto text-[10px] leading-relaxed text-slate-600">
                    {comparison.examples.map((diff) => <div key={diff.cell}>{diff.cell}: {first} = {diff.first}; {second} = {diff.second}</div>)}
                    {comparison.count > comparison.examples.length && <div>dan {comparison.count - comparison.examples.length} nilai lain.</div>}
                  </div>
                  {comparison.count > 0 && (
                    <select value={selections[first] ?? ''} onChange={(e) => { setSelections({ ...selections, [first]: e.target.value }); setPreview(null); setRecords([]); }} className="mt-2 w-full rounded-lg border border-amber-300 bg-white px-2.5 py-2 text-xs">
                      <option value="">Pilih tab final untuk diimpor</option>
                      <option value={first}>Gunakan {first}</option>
                      <option value={second}>Gunakan {second}</option>
                    </select>
                  )}
                </div>
              </div>
            </section>
          ))}
          {preview && <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
            <div className="font-black">Pratinjau: {preview.total.toLocaleString('id-ID')} nilai jadwal</div>
            <div className="mt-1">Reguler: {preview.standard.toLocaleString('id-ID')} · TA: {preview.ta} · RAFI: {preview.rafi} · Jadwal reguler yang sudah ada dan akan diperbarui: {preview.existingScheduleRows}</div>
            <div className="mt-1">Kode asli: {Object.entries(preview.shifts).map(([code, count]) => `${code} (${count})`).join(' · ')}</div>
            {preview.rosterOnlyNames.length > 0 && <div className="mt-2 text-amber-800">Nama tanpa akun OPERATOR yang cocok disimpan sebagai baris roster arsip; akun, role, dan identitas tidak diubah: {preview.rosterOnlyNames.join(', ')}</div>}
          </section>}
          {message && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">{message}</div>}
          {errors.length > 0 && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{errors.map((error) => <div key={error}>{error}</div>)}</div>}
        </div>
      </Modal>
    </>
  );
}
