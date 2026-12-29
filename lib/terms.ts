import type { Intake } from './intake';

/** Price and timeline are printed by this code from the confirmed terms. Claude never writes them. */
export interface Term { label: string; value: string; note: string; known: boolean }

export const STILL_OPEN = 'Still to be agreed with you';

export const money = (v: number, cur: string) => `${cur} ${v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;

export function feeTerm(i: Intake): Term {
  if (i.pricing_status === 'not_agreed') return { label: 'Price', value: STILL_OPEN, note: i.pricing_notes, known: true };
  if (i.pricing_status !== 'agreed' || !i.fee_min || !i.currency || !i.fee_basis) return { label: 'Price', value: 'Missing', note: i.pricing_notes, known: false };
  const range = !!i.fee_max && i.fee_max > i.fee_min;
  const amt = range ? `${money(i.fee_min, i.currency)} to ${money(i.fee_max!, i.currency)}` : money(i.fee_min, i.currency);
  const basis = { one_time: ['One-time project fee', ''], monthly: ['Monthly fee', ' per month'], hourly: ['Hourly rate', ' per hour'] }[i.fee_basis];
  return { label: range ? `Estimated ${basis[0].toLowerCase()}` : basis[0], value: amt + basis[1], note: i.pricing_notes, known: true };
}

export function timelineTerm(i: Intake): Term {
  if (i.timeline_status === 'not_agreed') return { label: 'Delivery period', value: STILL_OPEN, note: i.timeline_notes, known: true };
  if (i.timeline_status !== 'agreed' || !i.timeline_min || !i.timeline_unit) return { label: 'Delivery period', value: 'Missing', note: i.timeline_notes, known: false };
  const one = (v: number) => `${v} ${v === 1 ? i.timeline_unit.replace(/s$/, '') : i.timeline_unit}`;
  const range = i.timeline_max && i.timeline_max > i.timeline_min;
  return { label: 'Estimated delivery period', value: range ? `${i.timeline_min} to ${one(i.timeline_max!)}` : one(i.timeline_min), note: i.timeline_notes, known: true };
}
