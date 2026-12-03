/**
 * WORK PATTERN — pola kerja berbasis POSITION/JOB FUNCTION (bukan role).
 *
 * REGULAR (Shift Operator — DCS/Operator):
 *   8 hari kerja: 4 Pagi → 4 Malam, lalu 4 Off (siklus 12 hari, repeat)
 *
 * FIELD (Pemantau Lapangan):
 *   4 hari kerja: 4 Pagi, lalu 2 Off            (siklus 6 hari, repeat)
 */

export type PatternShift = 'PAGI' | 'MALAM' | 'OFF';

export interface WorkPattern {
  key: 'REGULAR' | 'FIELD';
  label: string;
  description: string;
  cycle: PatternShift[];
}

export const WORK_PATTERNS: Record<'REGULAR' | 'FIELD', WorkPattern> = {
  REGULAR: {
    key: 'REGULAR',
    label: 'ORF Shift 4-4-4',
    description: '4 hari Pagi → 4 hari Malam → 4 hari Off (siklus 12 hari)',
    cycle: ['PAGI', 'PAGI', 'PAGI', 'PAGI', 'MALAM', 'MALAM', 'MALAM', 'MALAM', 'OFF', 'OFF', 'OFF', 'OFF'],
  },
  FIELD: {
    key: 'FIELD',
    label: 'Field / Pemantau Lapangan',
    description: '4 hari kerja → 4 Pagi, lalu 2 Off (siklus 6 hari)',
    cycle: ['PAGI', 'PAGI', 'PAGI', 'PAGI', 'OFF', 'OFF'],
  },
};

/** Deret shift hasil pattern untuk `days` hari, dimulai pada offset tertentu dalam siklus. */
export function generatePatternShifts(
  pattern: WorkPattern,
  days: number,
  startOffset = 0
): PatternShift[] {
  const result: PatternShift[] = [];
  for (let i = 0; i < days; i++) {
    const offset = ((Math.trunc(startOffset) + i) % pattern.cycle.length + pattern.cycle.length) % pattern.cycle.length;
    result.push(pattern.cycle[offset]);
  }
  return result;
}

/**
 * Menentukan pattern default dari POSITION (job function), bukan role:
 * posisi mengandung "field"/"lapangan" → FIELD; selain itu REGULAR.
 */
export function patternFromPosition(position: string): 'REGULAR' | 'FIELD' {
  const p = (position || '').toLowerCase();
  if (p.includes('field') || p.includes('lapangan')) return 'FIELD';
  return 'REGULAR';
}

export function patternShiftLabel(shift: PatternShift): string {
  return shift === 'PAGI' ? 'Pg' : shift === 'MALAM' ? 'Mlm' : 'Off';
}
