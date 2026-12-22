/**
 * Load the Champions League knockout bracket from ESPN. Run it after each draw:
 *   1. after the play-off draw (late January): creates all 45 fixtures
 *   2. after the round-of-16 draw (late February): fills in the top-8 seeds
 * Later rounds fill themselves from results (propagate_bracket).
 *
 *   DRY_RUN=1 npx tsx --env-file=.env.local scripts/seed-ucl-knockouts.ts --half RMA,BVB,...
 *             npx tsx --env-file=.env.local scripts/seed-ucl-knockouts.ts --half RMA,BVB,...
 *
 * --half: the four SEEDED play-off clubs (league ranks 9-16) that UEFA drew into
 * one half of the bracket. It is the only fact ESPN doesn't publish; everything
 * else follows from league ranks. Always pass the same four.
 *
 * Idempotent. Only fills empty team slots; never changes a slot already set.
 */
import { createClient } from "@supabase/supabase-js";
import { pathToFileURL } from "node:url";

const UCL_ID = "a0000000-0000-4000-8000-000000002627";
const API = "https://site.api.espn.com/apis";

export interface KoEvent { home: string; away: string; leg: number; kickoff: string; venue: string | null }
export interface Row {
  match_number: number; stage: string; leg: number | null; tie_number: number | null;
  kickoff_at: string; home: string | null; away: string | null; venue: string | null; known: boolean;
}

// Provisional kickoffs until ESPN has the fixture. One minute past the hour ON
// PURPOSE: the score sync pairs team-less fixtures by exact kickoff time, which
// would guess wrong between two ties at the same hour. It heals the time later.
const DATES: Record<string, [string, string]> = {
  r16: ["2027-03-09T20:01:00Z", "2027-03-16T20:01:00Z"],
  qf: ["2027-04-06T19:01:00Z", "2027-04-13T19:01:00Z"],
  sf: ["2027-04-27T19:01:00Z", "2027-05-04T19:01:00Z"],
};
const FINAL_DATE = "2027-06-05T19:01:00Z";
// Slot order inside a half (matches bracket_nodes in migration 0035).
const SLOTS = [
  { seeded: [15, 16], opp: [17, 18], top: [1, 2] },
  { seeded: [9, 10], opp: [23, 24], top: [7, 8] },
  { seeded: [13, 14], opp: [19, 20], top: [3, 4] },
  { seeded: [11, 12], opp: [21, 22], top: [5, 6] },
];

/** Pure: turn ranks + drawn fixtures into the 45 bracket rows, or throw. */
export function planKnockouts(rank: Map<string, number>, playoff: KoEvent[], r16: KoEvent[], half: string[]): Row[] {
  const legs = (events: KoEvent[], home2: string) => {
    const second = events.find((e) => e.leg === 2 && e.home === home2);
    const first = events.find((e) => e.leg === 1 && e.away === home2 && e.home === second?.away);
    if (!first || !second) throw new Error(`missing a leg for ${home2}`);
    return { first, second };
  };
  if (playoff.length !== 16) throw new Error(`expected 16 play-off games, got ${playoff.length} (draw not on ESPN yet?)`);
  if (new Set(half).size !== 4) throw new Error("--half needs exactly four different clubs");

  const tieAt: string[] = []; // slot 0-7 -> seeded club
  for (const e of playoff.filter((x) => x.leg === 2)) {
    const r = rank.get(e.home) ?? 0, o = rank.get(e.away) ?? 0;
    const i = SLOTS.findIndex((s) => s.seeded.includes(r));
    if (i < 0 || !SLOTS[i].opp.includes(o)) throw new Error(`unexpected tie ${e.home} (${r}) v ${e.away} (${o})`);
    const k = i + (half.includes(e.home) ? 0 : 4);
    if (tieAt[k]) throw new Error(`${tieAt[k]} and ${e.home} can't share a half: check --half`);
    tieAt[k] = e.home;
  }
  if (half.some((c) => !tieAt.slice(0, 4).includes(c))) throw new Error("--half has a club that isn't a seeded play-off team");

  const rows: Row[] = [];
  const pair = (n1: number, n2: number, tie: number, stage: string, ev: { first: KoEvent; second: KoEvent } | null) => {
    const d = DATES[stage];
    for (const [n, leg, e] of [[n1, 1, ev?.first], [n2, 2, ev?.second]] as const) {
      rows.push({
        match_number: n, stage, leg, tie_number: tie, kickoff_at: e?.kickoff ?? d[leg - 1],
        home: e?.home ?? null, away: e?.away ?? null, venue: e?.venue ?? null, known: !!e,
      });
    }
  };
  tieAt.forEach((club, k) => pair(145 + k, 153 + k, k + 1, "playoff", legs(playoff, club)));
  for (let k = 0; k < 8; k++) {
    const { first } = legs(playoff, tieAt[k]);
    const clubs = [first.home, first.away];
    const e = r16.find((x) => x.leg === 2 && clubs.includes(x.away));
    if (e && !SLOTS[k % 4].top.includes(rank.get(e.home) ?? 0)) {
      throw new Error(`${e.home} (${rank.get(e.home)}) doesn't belong opposite ${e.away}: check --half`);
    }
    pair(161 + k, 169 + k, 9 + k, "r16", e ? legs(r16, e.home) : null);
  }
  // Each half holds one of seeds 1/2, one of 3/4, one of 5/6, one of 7/8.
  const seeds = rows.filter((r) => r.stage === "r16" && r.leg === 2 && r.home).map((r) => r.home);
  if (new Set(seeds).size !== seeds.length) throw new Error("a seed appears twice in the round of 16");
  for (let q = 0; q < 4; q++) pair(177 + q, 181 + q, 17 + q, "qf", null);
  for (let h = 0; h < 2; h++) pair(185 + h, 187 + h, 21 + h, "sf", null);
  rows.push({ match_number: 189, stage: "final", leg: null, tie_number: null, kickoff_at: FINAL_DATE, home: null, away: null, venue: null, known: false });
  return rows;
}

const norm = (v: unknown) =>
  String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const get = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`ESPN ${res.status}: ${url}`);
  return res.json();
};

/** ESPN dropped date ranges, so one request per match day. */
export async function fetchKoEvents(days: string[], slug: string, key: (t: any) => string): Promise<KoEvent[]> {
  const out: KoEvent[] = [];
  for (const d of days) {
    const data = await get(`${API}/site/v2/sports/soccer/uefa.champions/scoreboard?dates=${d}&limit=100`);
    for (const e of data.events ?? []) {
      const c = e.competitions[0];
      if (e.season?.slug !== slug || !c.leg?.value) continue;
      const side = (s: string) => key(c.competitors.find((x: any) => x.homeAway === s).team);
      out.push({ home: side("home"), away: side("away"), leg: c.leg.value, kickoff: new Date(e.date).toISOString(), venue: c.venue?.fullName ?? null });
    }
  }
  return out;
}
export async function fetchRanks(season: number, key: (t: any) => string): Promise<Map<string, number>> {
  const st = await get(`${API}/v2/sports/soccer/uefa.champions/standings?season=${season}`);
  const entries: any[] = (st.children?.[0] ?? st).standings.entries;
  const stat = (e: any, n: string) => Number(e.stats.find((s: any) => s.name === n)?.value);
  if (entries.length !== 36 || entries.some((e) => stat(e, "gamesPlayed") !== 8)) throw new Error("league phase isn't finished on ESPN");
  return new Map(entries.map((e) => [key(e.team), stat(e, "rank")]));
}

async function main() {
  const dry = process.env.DRY_RUN === "1";
  const i = process.argv.indexOf("--half");
  const half = (i > 0 ? process.argv[i + 1] ?? "" : "").split(",").map((s) => s.trim()).filter(Boolean);
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

  const { data: teams, error: tErr } = await db.from("teams").select("id, code, name_en").eq("tournament_id", UCL_ID);
  if (tErr) throw tErr;
  const codeOf = new Map((teams ?? []).flatMap((t) => [[norm(t.code), t.code], [norm(t.name_en), t.code]]));
  const idOf = new Map((teams ?? []).map((t) => [t.code as string, t.id as string]));
  const key = (t: any): string => {
    const c = codeOf.get(norm(t.displayName)) ?? codeOf.get(norm(t.abbreviation));
    if (!c) throw new Error(`unknown club: ${t.displayName}`);
    return c;
  };

  const rank = await fetchRanks(2026, key);
  const playoff = await fetchKoEvents(["20270216", "20270217", "20270223", "20270224"], "knockout-round-playoffs", key);
  const r16 = await fetchKoEvents(["20270309", "20270310", "20270316", "20270317"], "round-of-16", key);
  const plan = planKnockouts(rank, playoff, r16, half);
  for (const r of plan.filter((x) => x.leg !== 1)) console.log(r.match_number, r.stage, r.home ?? "?", "v", r.away ?? "?", r.kickoff_at);
  if (dry) return console.log("dry run: nothing written");

  const { data: now, error: nErr } = await db
    .from("matches").select("id, match_number, home_team_id, away_team_id").eq("tournament_id", UCL_ID).gte("match_number", 145);
  if (nErr) throw nErr;
  const existing = new Map((now ?? []).map((m) => [m.match_number as number, m]));
  const id = (c: string | null) => (c ? idOf.get(c)! : null);

  // Check everything before writing anything.
  for (const r of plan) {
    const m = existing.get(r.match_number);
    if (m && r.known && ((m.home_team_id && m.home_team_id !== id(r.home)) || (m.away_team_id && m.away_team_id !== id(r.away)))) {
      throw new Error(`match ${r.match_number} already has different teams: check --half`);
    }
  }
  const fresh = plan.filter((r) => !existing.has(r.match_number)).map(({ home, away, known: _k, ...r }) => ({
    ...r, tournament_id: UCL_ID, group_label: null, matchday: null, home_team_id: id(home), away_team_id: id(away),
  }));
  if (fresh.length) { const { error } = await db.from("matches").insert(fresh); if (error) throw error; }
  let filled = 0;
  for (const r of plan) {
    const m = existing.get(r.match_number);
    if (!m || !r.known || (m.home_team_id && m.away_team_id)) continue;
    const { error } = await db.from("matches")
      .update({ home_team_id: id(r.home), away_team_id: id(r.away), kickoff_at: r.kickoff_at, venue: r.venue }).eq("id", m.id);
    if (error) throw error;
    filled++;
  }
  console.log(`created ${fresh.length}, filled ${filled}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
