// Can the visitor order right now, and if not, why and until when. Pure, safe in the browser.
import { isOpenAt, nextOpening, type BranchTiming } from '@/lib/storefront/hours';

export type BranchState =
  | { kind: 'open' }
  /** open, but the restaurant paused new orders (busy kitchen) */
  | { kind: 'paused'; until: Date }
  /** temporary closure or closure period: reopens at */
  | { kind: 'back'; at: Date | null }
  /** outside the opening hours: opens next at (null when no hours are set) */
  | { kind: 'closed'; opens: Date | null };

export type StateInput = { timing: BranchTiming; ordersPausedUntil: string | null };

export function branchState(branch: StateInput, now: Date): BranchState {
  const t = now.getTime();
  const { timing } = branch;
  const tempClosed = timing.temp_closed_until !== null && Date.parse(timing.temp_closed_until) > t;
  const inClosure = timing.closures.some((c) => t >= Date.parse(c.starts_at) && t < Date.parse(c.ends_at));
  if (tempClosed || inClosure) return { kind: 'back', at: nextOpening(timing, now) };
  if (!isOpenAt(timing, now)) return { kind: 'closed', opens: nextOpening(timing, now) };
  if (branch.ordersPausedUntil && Date.parse(branch.ordersPausedUntil) > t) {
    return { kind: 'paused', until: new Date(branch.ordersPausedUntil) };
  }
  return { kind: 'open' };
}

export function canOrder(state: BranchState): boolean {
  return state.kind === 'open';
}
