// Development-only bracket states for /design-preview?screen=llave&tab=...
//   playoff   play-off draw made, round-of-16 seeds not drawn yet
//   octavos   round of 16 drawn, everything open
//   avanzada  quarter-finals under way, bracket closed: hits, misses, knocked-out picks, rivals
import type { BracketComparison, BracketMatchView, BracketNodeView, BracketView, Team } from '@/lib/types';

const T = (code: string, name: string, id: number): Team => ({
  id: code, code, nameEn: name, nameEs: name, flagEmoji: '', logoUrl: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png`,
  group: null, groupPosition: null, eliminated: false,
});
export const BRACKET_TEAMS = [
  T('RMA', 'Real Madrid', 86), T('BAR', 'Barcelona', 83), T('PSG', 'Paris Saint-Germain', 160), T('LIV', 'Liverpool', 364),
  T('ARS', 'Arsenal', 359), T('DOR', 'Borussia Dortmund', 124), T('MNC', 'Manchester City', 382), T('AVL', 'Aston Villa', 362),
  T('INT', 'Internazionale', 110), T('MUN', 'Bayern Munich', 132), T('ATM', 'Atlético Madrid', 1068), T('MAN', 'Manchester United', 360),
  T('POR', 'FC Porto', 437), T('BRU', 'Club Brugge', 570), T('NAP', 'Napoli', 114), T('ROM', 'AS Roma', 104),
  T('VIL', 'Villarreal', 102), T('GAL', 'Galatasaray', 432), T('SCP', 'Sporting CP', 2250), T('PSV', 'PSV Eindhoven', 148),
  T('LIL', 'Lille', 166), T('STU', 'VfB Stuttgart', 134), T('FEY', 'Feyenoord Rotterdam', 142), T('RBL', 'RB Leipzig', 11420),
];
const PO: [string, string][] = [['VIL', 'MUN'], ['GAL', 'STU'], ['INT', 'MAN'], ['MNC', 'NAP'], ['POR', 'ATM'], ['AVL', 'RBL'], ['BRU', 'ROM'], ['SCP', 'LIL']];
const SEEDS = ['RMA', 'ARS', 'PSG', 'DOR', 'BAR', 'LIV', 'FEY', 'PSV'];
const PO_WIN = ['MUN', 'GAL', 'INT', 'MNC', 'ATM', 'AVL', 'BRU', 'SCP'];
const R16_WIN = ['RMA', 'ARS', 'INT', 'MNC', 'BAR', 'LIV', 'FEY', 'SCP'];

const LABEL = [['15/16', '17/18', '1/2'], ['9/10', '23/24', '7/8'], ['13/14', '19/20', '3/4'], ['11/12', '21/22', '5/6']];
const NODES: BracketNodeView[] = [
  ...PO.map((_, k) => ({ matchNumber: 153 + k, round: 'playoff', homeRef: `S${LABEL[k % 4][0]}`, awayRef: `S${LABEL[k % 4][1]}`, points: 4 })),
  ...PO.map((_, k) => ({ matchNumber: 169 + k, round: 'r16', homeRef: `S${LABEL[k % 4][2]}`, awayRef: `W${153 + k}`, points: 8 })),
  ...[0, 1, 2, 3].map((q) => ({ matchNumber: 181 + q, round: 'qf', homeRef: `W${169 + 2 * q}`, awayRef: `W${170 + 2 * q}`, points: 16 })),
  ...[0, 1].map((h) => ({ matchNumber: 187 + h, round: 'sf', homeRef: `W${181 + 2 * h}`, awayRef: `W${182 + 2 * h}`, points: 30 })),
  { matchNumber: 189, round: 'final', homeRef: 'W187', awayRef: 'W188', points: 55 },
];

export function mockBracket(state: string): { bracket: BracketView; comparison: BracketComparison } {
  const late = state === 'avanzada', drawn = late || state === 'octavos';
  const at = (days: number, h = 20) => { const d = new Date(Date.now() + days * 86_400_000); d.setUTCHours(h, 0, 0, 0); return d.toISOString(); };
  const start = late ? -50 : drawn ? -20 : 12;
  const mine: Record<number, string> = late
    ? { 153: 'MUN', 154: 'GAL', 155: 'MAN', 156: 'MNC', 157: 'ATM', 158: 'AVL', 159: 'ROM', 160: 'SCP', 169: 'RMA', 170: 'ARS', 171: 'PSG', 172: 'MNC', 173: 'BAR', 174: 'LIV', 175: 'FEY', 176: 'SCP', 181: 'RMA', 182: 'PSG', 183: 'BAR', 184: 'FEY', 187: 'PSG', 188: 'BAR', 189: 'PSG' }
    : drawn ? { 153: 'MUN', 154: 'GAL', 155: 'INT', 169: 'RMA', 170: 'ARS', 171: 'PSG' } : { 153: 'MUN', 154: 'GAL' };
  const matches: BracketMatchView[] = [];
  const tie = (first: number, second: number, n: number, day: number, h: string | null, a: string | null, win: string | null, live = false) => {
    const base = { stage: 'qf' as const, myHomeScore: null, myAwayScore: null, tieNumber: n };
    matches.push({ ...base, matchId: `m${first}`, matchNumber: first, leg: 1, kickoffAt: at(day), homeTeamId: a, awayTeamId: h, myAdvancerTeamId: null, score: win || live ? { home: 1, away: 1 } : null, advancedTeamId: null });
    matches.push({ ...base, matchId: `m${second}`, matchNumber: second, leg: 2, kickoffAt: at(day + 7), homeTeamId: h, awayTeamId: a, myAdvancerTeamId: mine[second] ?? null, score: win ? (win === h ? { home: 2, away: 0 } : { home: 0, away: 1 }) : null, advancedTeamId: win });
  };
  PO.forEach(([h, a], k) => tie(145 + k, 153 + k, k + 1, start, h, a, drawn ? PO_WIN[k] : null));
  PO.forEach((_, k) => tie(161 + k, 169 + k, 9 + k, start + 22, drawn ? SEEDS[k] : null, drawn ? PO_WIN[k] : null, late ? R16_WIN[k] : null));
  // Quarter-finals: two ties have played their first leg, two are still open.
  [0, 1, 2, 3].forEach((q) => tie(177 + q, 181 + q, 17 + q, late ? (q % 2 ? 2 : -2) : start + 50, late ? R16_WIN[2 * q] : null, late ? R16_WIN[2 * q + 1] : null, null, late && q % 2 === 0));
  [0, 1].forEach((h) => tie(185 + h, 187 + h, 21 + h, start + 72, null, null, null));
  matches.push({ matchId: 'm189', matchNumber: 189, stage: 'final', leg: null, tieNumber: null, kickoffAt: at(start + 110), homeTeamId: null, awayTeamId: null, myAdvancerTeamId: mine[189] ?? null, myHomeScore: null, myAwayScore: null, score: null, advancedTeamId: null });

  const actual: Record<number, string> = {};
  for (const m of matches) if (m.advancedTeamId) actual[m.matchNumber] = m.advancedTeamId;
  const peer = (userId: string, displayName: string, points: number, advancers: Record<number, string>, isMe = false) =>
    ({ userId, displayName, isMe, advancers, points, correctPicks: 0, alivePicks: 0, championTeamId: null, bootPick: null, ballPick: null });
  return {
    bracket: { nodes: NODES, lockAt: new Date(new Date(at(start + 22)).getTime() - 900_000).toISOString(), locked: late, fullyUnlocked: false, matches },
    comparison: drawn ? {
      available: true, actualAdvancers: actual, eliminatedTeamIds: [],
      peers: [
        peer('b', 'Danny', late ? 76 : 12, mine, true),
        peer('a', 'PollArmando', late ? 68 : 16, { ...mine, 155: 'INT', 171: 'INT', 170: 'GAL', 181: 'ARS' }),
        peer('c', 'JuanMan', late ? 52 : 8, { ...mine, 153: 'VIL', 173: 'ATM' }),
      ],
    } : { available: false, actualAdvancers: {}, eliminatedTeamIds: [], peers: [] },
  };
}
