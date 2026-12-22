import { describe, it, expect } from 'vitest';
import { buildTies, tieLockMs, sidesOf, validPick, applyPick, aggregateOf } from '../src/lib/ucl-bracket';
import type { BracketMatchView, BracketNodeView } from '../src/lib/types';

const m = (n: number, o: Partial<BracketMatchView> = {}): BracketMatchView => ({
  matchId: `id${n}`, matchNumber: n, stage: 'qf', kickoffAt: '2027-04-13T19:00:00Z', homeTeamId: null, awayTeamId: null,
  myAdvancerTeamId: null, myHomeScore: null, myAwayScore: null, leg: null, tieNumber: null, score: null, advancedTeamId: null, ...o,
});
const node = (matchNumber: number, round: string, homeRef: string, awayRef: string): BracketNodeView => ({ matchNumber, round, homeRef, awayRef, points: 1 });

// Two semis (A-B, C-D) over two legs, one final.
const NODES = [node(11, 'sf', 'S1', 'S2'), node(12, 'sf', 'S3', 'S4'), node(13, 'final', 'W11', 'W12')];
const world = (o: { sf1?: Partial<BracketMatchView>; leg1?: Partial<BracketMatchView>; final?: Partial<BracketMatchView> } = {}) => buildTies(NODES, [
  m(1, { leg: 1, tieNumber: 1, homeTeamId: 'B', awayTeamId: 'A', kickoffAt: '2027-04-06T19:00:00Z', ...o.leg1 }),
  m(2, { leg: 1, tieNumber: 2, homeTeamId: 'D', awayTeamId: 'C', kickoffAt: '2027-04-07T19:00:00Z' }),
  m(11, { leg: 2, tieNumber: 1, homeTeamId: 'A', awayTeamId: 'B', ...o.sf1 }),
  m(12, { leg: 2, tieNumber: 2, homeTeamId: 'C', awayTeamId: 'D' }),
  m(13, { kickoffAt: '2027-06-05T19:00:00Z', ...o.final }),
]);

describe('two-legged bracket', () => {
  it('locks a tie 15 min before its FIRST leg, or at an earlier deadline', () => {
    const tie = world().get(11)!;
    expect(new Date(tieLockMs(tie)).toISOString()).toBe('2027-04-06T18:45:00.000Z');
    expect(tieLockMs(tie, 1000)).toBe(1000);
  });

  it('builds later rounds from picks, and rejects teams that cannot be there', () => {
    const t = world();
    expect(sidesOf(t, { 11: 'A' }, 13)).toEqual({ home: 'A', away: null });
    expect(validPick(t, { 11: 'A', 12: 'C', 13: 'C' }, 13)).toBe('C');
    expect(validPick(t, { 11: 'A', 12: 'C', 13: 'B' }, 13)).toBeNull();
    expect(validPick(t, { 13: 'A' }, 13)).toBeNull(); // skipped the semi
  });

  it('clears later picks that relied on a changed pick', () => {
    const t = world();
    expect(applyPick(t, { 11: 'A', 12: 'C', 13: 'A' }, 11, 'B')).toEqual({ 11: 'B', 12: 'C', 13: null });
    expect(applyPick(t, { 11: 'A', 12: 'C', 13: 'C' }, 11, 'B')).toEqual({ 11: 'B', 12: 'C', 13: 'C' });
  });

  it('real results beat predictions', () => {
    const t = world({ sf1: { advancedTeamId: 'B' } });
    expect(sidesOf(t, { 11: 'A', 12: 'C' }, 13)).toEqual({ home: 'B', away: 'C' });
    expect(validPick(t, { 11: 'A', 12: 'C', 13: 'A' }, 13)).toBeNull();
  });

  it('adds up the aggregate with sides swapped in leg 1', () => {
    const t = world({ leg1: { score: { home: 2, away: 1 } }, sf1: { score: { home: 3, away: 0 } } });
    expect(aggregateOf(t.get(11)!)).toEqual({ home: 4, away: 2 });
    expect(aggregateOf(t.get(12)!)).toBeNull();
  });
});
