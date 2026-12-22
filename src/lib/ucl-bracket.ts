/**
 * Two-legged knockout bracket logic (Champions League). Pure: shared by the
 * bracket screen and by submitBracket's validation, so both agree on who can
 * be picked and when a tie closes. The tree itself is data (bracket_nodes).
 *
 * A tie is identified by its DECIDING match number (leg 2, or the final).
 */
import { LOCK_BEFORE_KICKOFF_MS } from './tournament';
import type { BracketMatchView, BracketNodeView } from './types';

/** deciding match number -> team picked to advance */
export type Picks = Record<number, string | null>;
export type Sides = { home: string | null; away: string | null };

export interface Tie {
  number: number;
  round: string;
  points: number;
  homeRef: string;
  awayRef: string;
  deciding: BracketMatchView;
  leg1: BracketMatchView | null;
}

export function buildTies(nodes: BracketNodeView[], matches: BracketMatchView[]): Map<number, Tie> {
  const byNumber = new Map(matches.map((m) => [m.matchNumber, m]));
  const ties = new Map<number, Tie>();
  for (const n of [...nodes].sort((a, b) => a.matchNumber - b.matchNumber)) {
    const deciding = byNumber.get(n.matchNumber);
    if (!deciding) continue;
    ties.set(n.matchNumber, {
      number: n.matchNumber, round: n.round, points: n.points, homeRef: n.homeRef, awayRef: n.awayRef, deciding,
      leg1: deciding.tieNumber == null ? null
        : matches.find((m) => m.leg === 1 && m.tieNumber === deciding.tieNumber) ?? null,
    });
  }
  return ties;
}

/** A tie closes 15 min before its FIRST game, or at the entry deadline if sooner. */
export function tieLockMs(tie: Tie, deadlineMs: number = Infinity): number {
  const first = Math.min(...[tie.leg1, tie.deciding].flatMap((m) => (m ? [new Date(m.kickoffAt).getTime()] : [])));
  return Math.min(deadlineMs, first - LOCK_BEFORE_KICKOFF_MS);
}

export function feederOf(ref: string): { kind: 'W' | 'L'; number: number } | null {
  const m = /^([WL])(\d+)$/.exec(ref);
  return m ? { kind: m[1] as 'W' | 'L', number: Number(m[2]) } : null;
}

/**
 * Who plays a tie: the real teams once known; otherwise the feeder's real
 * advancer; otherwise the player's own (still valid) pick for the feeder.
 */
export function sidesOf(ties: Map<number, Tie>, picks: Picks, number: number): Sides {
  const tie = ties.get(number);
  if (!tie) return { home: null, away: null };
  const side = (ref: string, real: string | null): string | null => {
    if (real) return real;
    const f = feederOf(ref);
    const src = f && ties.get(f.number);
    if (!f || !src) return null;
    const adv = src.deciding.advancedTeamId ?? validPick(ties, picks, f.number);
    if (f.kind === 'W' || !adv) return adv;
    const s = sidesOf(ties, picks, f.number);
    return adv === s.home ? s.away : s.home;
  };
  return { home: side(tie.homeRef, tie.deciding.homeTeamId), away: side(tie.awayRef, tie.deciding.awayTeamId) };
}

/** The pick for a tie, or null when that team is not (or no longer) in it. */
export function validPick(ties: Map<number, Tie>, picks: Picks, number: number): string | null {
  const p = picks[number];
  if (!p) return null;
  const s = sidesOf(ties, picks, number);
  return p === s.home || p === s.away ? p : null;
}

/** Pick a team; later picks that depended on the old choice are cleared. */
export function applyPick(ties: Map<number, Tie>, picks: Picks, number: number, teamId: string): Picks {
  const next: Picks = { ...picks, [number]: teamId };
  for (const n of ties.keys()) {
    if (n !== number && validPick(ties, picks, n) && !validPick(ties, next, n)) next[n] = null;
  }
  return next;
}

/** Aggregate score oriented to the deciding match's home/away. Null until a leg is played. */
export function aggregateOf(tie: Tie): { home: number; away: number } | null {
  const a = tie.leg1?.score, b = tie.deciding.score;
  if (!a && !b) return null;
  return { home: (a?.away ?? 0) + (b?.home ?? 0), away: (a?.home ?? 0) + (b?.away ?? 0) };
}
