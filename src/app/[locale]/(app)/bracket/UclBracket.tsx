'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Check, ChevronRight, HelpCircle, LayoutList, Lock, GitBranch, X } from 'lucide-react';
import { TrophyMark } from '@/components/shared/brand';
import { Flag } from '@/components/shared/Flag';
import { submitBracket } from '@/lib/api';
import { shortTeamName } from '@/lib/team-names';
import {
  aggregateOf, applyPick, buildTies, feederOf, sidesOf, tieLockMs, validPick, type Picks, type Tie,
} from '@/lib/ucl-bracket';
import { cn } from '@/lib/utils';
import type { BracketComparison, BracketView, Locale, Team } from '@/lib/types';

const ROUNDS = [
  { id: 'playoff', es: 'Play-off', en: 'Play-off' },
  { id: 'r16', es: 'Octavos', en: 'Round of 16' },
  { id: 'qf', es: 'Cuartos', en: 'Quarters' },
  { id: 'sf', es: 'Semis', en: 'Semis' },
  { id: 'final', es: 'Final', en: 'Final' },
];

type Status = 'hit' | 'miss' | null;

/**
 * Champions League bracket: tap who advances in each two-legged tie. Picks save
 * as you tap. A play-off tie closes 15 min before its first leg; everything else
 * closes at once when the round of 16 starts (lockAt). Rivals' picks for a tie
 * appear once it closes.
 */
export function UclBracket({ bracket, comparison, teams, locale }: {
  bracket: BracketView;
  comparison: BracketComparison;
  teams: Team[];
  locale: Locale;
}) {
  const es = locale === 'es';
  const ties = React.useMemo(() => buildTies(bracket.nodes, bracket.matches), [bracket]);
  const teamById = React.useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const deadlineMs = bracket.lockAt ? new Date(bracket.lockAt).getTime() : Infinity;

  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // ---- picks: shown immediately, saved in tap order ----
  const [mine, setMine] = React.useState<Picks>(() =>
    Object.fromEntries([...ties.values()].map((t) => [t.number, t.deciding.myAdvancerTeamId])));
  const savedRef = React.useRef<Picks>(mine);
  const latestRef = React.useRef<Picks>(mine);
  const queueRef = React.useRef<Promise<void>>(Promise.resolve());
  const [save, setSave] = React.useState<{ state: 'idle' | 'saving' | 'saved' | 'error'; message?: string }>({ state: 'idle' });

  const choose = (number: number, teamId: string) => {
    const next = applyPick(ties, latestRef.current, number, teamId);
    latestRef.current = next;
    setMine(next);
    setSave({ state: 'saving' });
    queueRef.current = queueRef.current.then(async () => {
      const target = latestRef.current; // rapid taps collapse into one save
      const changed = [...ties.values()].filter((t) => (target[t.number] ?? null) !== (savedRef.current[t.number] ?? null));
      if (changed.length === 0) return;
      let error: string | null = null;
      try {
        const res = await submitBracket({
          picks: changed.map((t) => ({ matchId: t.deciding.matchId, advancerTeamId: target[t.number] ?? null, homeScore: null, awayScore: null })),
        });
        if (!res.ok) error = res.error;
      } catch {
        error = es ? 'Sin conexión. Tu último cambio no se guardó.' : 'No connection. Your last change was not saved.';
      }
      if (error) {
        // Show what is really stored, never a pick that didn't save.
        latestRef.current = savedRef.current;
        setMine(savedRef.current);
        setSave({ state: 'error', message: error });
      } else {
        savedRef.current = target;
        if (latestRef.current === target) setSave({ state: 'saved' });
      }
    });
  };

  // ---- whose bracket ----
  const searchParams = useSearchParams();
  const [peerId, setPeerId] = React.useState<string | null>(() => searchParams.get('peer'));
  const peer = comparison.peers.find((p) => p.userId === peerId && !p.isMe) ?? null;
  const me = comparison.peers.find((p) => p.isMe) ?? null;
  const picks = peer ? peer.advancers : mine;

  // ---- derived state per tie ----
  const reached = React.useMemo(() => {
    const s = new Set<string>();
    for (const t of ties.values()) if (t.deciding.advancedTeamId) s.add(`${t.round}:${t.deciding.advancedTeamId}`);
    return s;
  }, [ties]);
  const isLocked = (t: Tie) => !bracket.fullyUnlocked && now >= tieLockMs(t, deadlineMs);
  // Same rule as the leaderboard: a team that reached the round pays, wherever you drew it.
  const statusOf = (t: Tie): Status => {
    const p = picks[t.number];
    if (!p) return null;
    if (reached.has(`${t.round}:${p}`)) return 'hit';
    return t.deciding.advancedTeamId ? 'miss' : null;
  };
  const popularity = (t: Tie, teamId: string | null) => {
    if (!teamId || !comparison.available || !isLocked(t)) return null;
    const voted = comparison.peers.filter((p) => p.advancers[t.number]);
    if (voted.length === 0) return null;
    return Math.round((voted.filter((p) => p.advancers[t.number] === teamId).length / voted.length) * 100);
  };

  const byRound = React.useMemo(
    () => ROUNDS.map((r) => ({ ...r, ties: [...ties.values()].filter((t) => t.round === r.id) })),
    [ties]
  );
  const canPick = (t: Tie) => {
    if (peer || isLocked(t)) return false;
    const s = sidesOf(ties, mine, t.number);
    return !!s.home && !!s.away;
  };
  const [roundId, setRoundId] = React.useState(() => {
    // Open on the first round that still needs a pick, else the latest one with real teams.
    const todo = byRound.find((r) => r.ties.some((t) => canPick(t) && !validPick(ties, mine, t.number)));
    const live = [...byRound].reverse().find((r) => r.ties.some((t) => t.deciding.homeTeamId && t.deciding.awayTeamId));
    return (todo ?? live ?? byRound[0]).id;
  });
  const [view, setView] = React.useState<'rounds' | 'tree'>('rounds');
  const roundIdx = byRound.findIndex((r) => r.id === roundId);
  const round = byRound[roundIdx];
  const nextRound = byRound[roundIdx + 1];
  const pickedIn = (r: (typeof byRound)[number]) => r.ties.filter((t) => (isLocked(t) ? picks[t.number] : validPick(ties, picks, t.number))).length;

  // ---- labels ----
  const name = (id: string) => {
    const t = teamById.get(id);
    return t ? shortTeamName(es ? t.nameEs : t.nameEn) : '—';
  };
  const slotLabel = (ref: string): string => {
    const or = es ? ' o ' : ' or ';
    const f = feederOf(ref);
    if (f) {
      const s = sidesOf(ties, picks, f.number);
      return s.home && s.away ? `${name(s.home)}${or}${name(s.away)}` : (es ? 'Por definir' : 'To be decided');
    }
    const seeds = ref.replace(/^S/, '').split('/');
    return es ? seeds.map((n) => `${n}.º`).join(or) : seeds.map((n) => `#${n}`).join(or);
  };
  const fmt = (iso: string | number, o: Intl.DateTimeFormatOptions) =>
    new Date(iso).toLocaleString(es ? 'es-CO' : 'en-US', { timeZone: 'America/New_York', ...o })
      .replace(/\s/g, ' '); // server and browser disagree on narrow spaces
  const lockText = (ms: number) => fmt(ms, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + ' ET';
  const day = (iso: string) => fmt(iso, { day: 'numeric', month: 'short' }).replace(/\bde\b|\./g, '').replace(/\s+/g, ' ');

  const final = byRound[4].ties[0];
  const champion = final ? picks[final.number] ?? null : null;
  const championOut = !!champion && !validPick(ties, picks, final.number);
  const r16Drawn = byRound[1].ties.some((t) => t.deciding.homeTeamId && t.deciding.awayTeamId);
  const closesAll = bracket.fullyUnlocked || now >= deadlineMs ? null
    : r16Drawn && bracket.lockAt ? (es ? `Toda la llave cierra ${lockText(deadlineMs)}.` : `The whole bracket closes ${lockText(deadlineMs)}.`)
    : (es ? 'Toda la llave cierra cuando empiecen los octavos.' : 'The whole bracket closes when the round of 16 starts.');
  const points = (peer ?? me)?.points ?? 0;
  const anyDecided = reached.size > 0;

  return (
    <div className="mx-auto max-w-4xl pb-28">
      {/* HEADER */}
      <section className="ucl-sky rounded-2xl border border-white/10 p-4 text-white sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-2xl font-bold">
              <TrophyMark className="h-6 w-6" />
              {es ? 'La Llave' : 'The Bracket'}
            </h1>
            <p className="mt-1.5 text-sm text-blue-100/80">
              {peer ? (es ? `La llave de ${peer.displayName}.` : `${peer.displayName}'s bracket.`)
                : final && isLocked(final) ? (es ? 'La llave ya cerró. A sufrir.' : 'The bracket is closed. Enjoy the ride.')
                : (es ? 'Toca quién avanza. Se guarda solo.' : 'Tap who advances. It saves itself.')}
            </p>
            {closesAll && <p className="mt-1 text-sm font-semibold text-white">{closesAll}</p>}
            <Link href={`/${locale}/rules`} className="mt-1 inline-flex min-h-8 items-center gap-1 text-xs font-semibold text-blue-200">
              <HelpCircle className="h-3.5 w-3.5" aria-hidden />{es ? 'Cómo se puntúa' : 'How scoring works'}
            </Link>
          </div>
          <div className="max-w-[45%] shrink-0 text-right">
            <div className="text-xs font-medium text-blue-100/80">
              {peer ? (es ? `Campeón de ${peer.displayName}` : `${peer.displayName}'s champion`) : (es ? 'Tu campeón' : 'Your champion')}
            </div>
            {champion ? (
              <div className="mt-1 flex items-center justify-end gap-2">
                <span className={cn('truncate text-lg font-bold', championOut && 'text-blue-100/60 line-through')}>{name(champion)}</span>
                <Crest team={teamById.get(champion)} className="h-9 w-9" />
              </div>
            ) : (
              <div className="mt-1 text-sm text-blue-100/70">{peer && final && !isLocked(final) ? (es ? 'Oculto por ahora' : 'Hidden for now') : (es ? 'Sin elegir' : 'Not picked')}</div>
            )}
            {anyDecided && <div className="mt-1 text-sm font-bold text-amber-300">{points} pts</div>}
          </div>
        </div>
      </section>

      {/* CONTROLS */}
      <div className="mt-3 flex items-center justify-between gap-2">
        {comparison.available && comparison.peers.length > 1 ? (
          <label className="flex min-w-0 items-center gap-2 text-sm">
            <span className="shrink-0 text-muted-foreground">{es ? 'Viendo' : 'Viewing'}</span>
            <select
              value={peer?.userId ?? ''}
              onChange={(e) => setPeerId(e.target.value || null)}
              className="h-10 min-w-0 max-w-[46vw] truncate rounded-lg border border-border bg-card px-2.5 font-semibold sm:max-w-xs"
            >
              <option value="">{es ? 'Tu llave' : 'Your bracket'}</option>
              {comparison.peers.filter((p) => !p.isMe).map((p) => (
                <option key={p.userId} value={p.userId}>{p.displayName}{anyDecided ? ` · ${p.points} pts` : ''}</option>
              ))}
            </select>
          </label>
        ) : <span />}
        <button
          type="button"
          onClick={() => setView((v) => (v === 'rounds' ? 'tree' : 'rounds'))}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-semibold hover:border-primary/60"
        >
          {view === 'rounds' ? <GitBranch className="h-4 w-4" aria-hidden /> : <LayoutList className="h-4 w-4" aria-hidden />}
          {view === 'rounds' ? (es ? 'Ver completa' : 'Full bracket') : (es ? 'Por ronda' : 'By round')}
        </button>
      </div>

      {view === 'tree' ? (
        <TreeView
          rounds={byRound} picks={picks} es={es} onOpen={(r) => { setRoundId(r); setView('rounds'); }}
          sides={(n) => sidesOf(ties, picks, n)} statusOf={statusOf} name={name} slotLabel={slotLabel} teamById={teamById}
        />
      ) : (
        <>
          {/* ROUND TABS */}
          <div className="mt-3 grid grid-cols-5 gap-1 rounded-xl bg-secondary/60 p-1" role="group" aria-label={es ? 'Rondas' : 'Rounds'}>
            {byRound.map((r) => {
              const active = r.id === roundId;
              return (
                <button
                  key={r.id} type="button" aria-pressed={active} onClick={() => setRoundId(r.id)}
                  className={cn('min-h-12 rounded-lg px-0.5 text-[13px] font-semibold leading-tight',
                    active ? 'bg-primary/20 text-foreground ring-1 ring-inset ring-primary/50' : 'text-muted-foreground hover:text-foreground')}
                >
                  {es ? r.es : r.en === 'Round of 16' ? 'R16' : r.en}
                  <span className={cn('block text-xs font-medium tabular-nums', active ? 'text-primary' : 'text-muted-foreground')}>
                    {pickedIn(r)}/{r.ties.length}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mb-2.5 mt-4 flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-bold">{es ? round.es : round.en}</h2>
            <span className="text-sm text-muted-foreground">
              <strong className="text-foreground">+{round.ties[0]?.points}</strong> {round.id === 'final'
                ? (es ? 'si aciertas el campeón' : 'for the champion')
                : (es ? 'por equipo acertado' : 'per correct team')}
            </span>
          </div>

          <div className={cn('grid gap-3', round.id !== 'final' && 'sm:grid-cols-2')}>
            {round.ties.map((tie) => (
              <TieCard
                key={tie.number} tie={tie} es={es}
                sides={sidesOf(ties, picks, tie.number)} pick={picks[tie.number] ?? null}
                status={statusOf(tie)} locked={isLocked(tie)} hidden={!!peer && !isLocked(tie)}
                canPick={canPick(tie)} onPick={(id) => choose(tie.number, id)}
                name={name} slotLabel={slotLabel} teamById={teamById} popularity={popularity} day={day}
                lockLabel={lockText(tieLockMs(tie, deadlineMs))}
              />
            ))}
          </div>

          {nextRound && (
            <button
              type="button"
              onClick={() => { setRoundId(nextRound.id); window.scrollTo({ top: 0 }); }}
              className="mt-4 flex min-h-12 w-full items-center justify-center gap-1 rounded-xl border border-border bg-card text-sm font-bold hover:border-primary/60"
            >
              {es ? `Seguir a ${nextRound.es}` : `On to ${nextRound.en}`}<ChevronRight className="h-4 w-4" aria-hidden />
            </button>
          )}
        </>
      )}

      {/* SAVE STATUS */}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-30 flex justify-center px-4 md:bottom-6">
        {save.state !== 'idle' && (
          <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-semibold shadow-lg',
            save.state === 'error' ? 'border-destructive bg-destructive text-destructive-foreground' : 'border-border bg-card')}>
            {save.state === 'saving' ? (es ? 'Guardando…' : 'Saving…')
              : save.state === 'saved' ? <><Check className="h-4 w-4 text-primary" aria-hidden />{es ? 'Guardado' : 'Saved'}</>
              : save.message}
          </span>
        )}
      </div>
    </div>
  );
}

function Crest({ team, className }: { team: Team | undefined; className: string }) {
  if (!team) return <span className={cn('inline-block shrink-0 rounded-full border border-dashed border-muted-foreground/40', className)} />;
  return <Flag code={team.code} emoji={team.flagEmoji} logoUrl={team.logoUrl} className={cn('inline-block shrink-0 object-contain', className)} />;
}

function TieCard({ tie, es, sides, pick, status, locked, hidden, canPick, onPick, name, slotLabel, teamById, popularity, day, lockLabel }: {
  tie: Tie; es: boolean; sides: { home: string | null; away: string | null }; pick: string | null; status: Status;
  locked: boolean; hidden: boolean; canPick: boolean; onPick: (teamId: string) => void;
  name: (id: string) => string; slotLabel: (ref: string) => string; teamById: Map<string, Team>;
  popularity: (t: Tie, teamId: string | null) => number | null; day: (iso: string) => string; lockLabel: string;
}) {
  const agg = aggregateOf(tie);
  const real = !!tie.deciding.homeTeamId && !!tie.deciding.awayTeamId;
  const known = !!sides.home && !!sides.away;
  // The team you sent through here isn't in this tie any more.
  const lost = pick && (known || locked) && pick !== sides.home && pick !== sides.away && status !== 'hit' ? pick : null;

  const footer = hidden ? (es ? 'Su elección se ve cuando cierre el cruce' : 'Their pick shows once this tie locks')
    : locked ? null
    : canPick ? `${es ? 'Cierra' : 'Locks'} ${lockLabel}`
    : [tie.homeRef, tie.awayRef].some((r) => !feederOf(r)) ? (es ? 'Se abre con el sorteo' : 'Opens after the draw')
    : (es ? 'Primero elige la ronda anterior' : 'Pick the previous round first');

  return (
    <article className={cn('overflow-hidden rounded-2xl border bg-card', status === 'hit' ? 'border-amber-500/60' : 'border-border')}>
      <header className="flex min-h-9 items-center justify-between gap-2 px-3.5 text-xs text-muted-foreground">
        <span>
          {!real ? (es ? 'Fecha por confirmar' : 'Date to be confirmed')
            : tie.leg1 ? `${es ? 'Ida' : '1st leg'} ${day(tie.leg1.kickoffAt)} · ${es ? 'Vuelta' : '2nd leg'} ${day(tie.deciding.kickoffAt)}`
            : day(tie.deciding.kickoffAt)}
          {status === 'hit' && <strong className="ml-2 text-amber-500">+{tie.points}</strong>}
        </span>
        {agg && tie.leg1 ? <span className="flex pr-9 text-right" aria-hidden><i className="w-7 not-italic">{es ? 'Ida' : '1st'}</i><i className="w-8 not-italic">{es ? 'Vta' : '2nd'}</i><i className="w-8 not-italic font-bold">{es ? 'Glb' : 'Agg'}</i></span>
          : locked ? <span className="inline-flex items-center gap-1"><Lock className="h-3 w-3" aria-hidden />{es ? 'Cerrado' : 'Locked'}</span> : null}
      </header>
      <div role="radiogroup" aria-label={known ? `${name(sides.home!)} – ${name(sides.away!)}` : undefined}>
        {(['home', 'away'] as const).map((side) => {
          const id = sides[side];
          const mine = !!id && pick === id;
          const out = !!tie.deciding.advancedTeamId && tie.deciding.advancedTeamId !== id;
          const through = !!id && tie.deciding.advancedTeamId === id;
          const pct = popularity(tie, id);
          const leg1 = tie.leg1?.score ? (side === 'home' ? tie.leg1.score.away : tie.leg1.score.home) : null;
          return (
            <button
              key={side} type="button" role="radio" aria-checked={mine} disabled={!canPick || !id}
              onClick={() => id && onPick(id)}
              className={cn('flex min-h-14 w-full items-center gap-3 border-t border-border/70 px-3.5 text-left disabled:cursor-default',
                mine && (status === 'hit' ? 'bg-amber-500/15' : status === 'miss' ? 'bg-destructive/10' : 'bg-primary/15'),
                canPick && !mine && 'hover:bg-secondary/60')}
            >
              <Crest team={id ? teamById.get(id) : undefined} className="h-7 w-7" />
              <span className={cn('min-w-0 flex-1 truncate', id ? 'text-base font-semibold' : 'text-sm text-muted-foreground', out && 'font-medium text-muted-foreground')}>
                {id ? name(id) : slotLabel(side === 'home' ? tie.homeRef : tie.awayRef)}
                {through && <span className="sr-only">{es ? ' avanzó' : ' went through'}</span>}
              </span>
              {pct !== null && <span className="text-xs tabular-nums text-muted-foreground" title={es ? 'de la liga lo eligió' : 'of the league picked them'}>{pct}%</span>}
              {agg && (tie.leg1
                ? <span className="flex text-right text-sm tabular-nums">
                    <span className="w-7 text-muted-foreground">{leg1 ?? '–'}</span>
                    <span className="w-8 text-muted-foreground">{tie.deciding.score?.[side] ?? '–'}</span>
                    <span className="w-8 font-bold">{agg[side]}</span>
                  </span>
                : <span className="w-8 text-right font-bold tabular-nums">{agg[side]}</span>)}
              {id && (
                <span aria-hidden className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2',
                  !mine ? (canPick ? 'border-muted-foreground/60' : 'border-transparent')
                    : status === 'hit' ? 'border-amber-500 bg-amber-500 text-background'
                    : status === 'miss' ? 'border-destructive bg-destructive text-destructive-foreground'
                    : 'border-primary bg-primary text-primary-foreground')}>
                  {mine && (status === 'miss' ? <X className="h-3.5 w-3.5" strokeWidth={3} /> : <Check className="h-3.5 w-3.5" strokeWidth={3} />)}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {(lost || footer) && (
        <footer className={cn('border-t border-border/70 px-3.5 py-2 text-xs', lost ? 'font-semibold text-amber-500' : 'text-muted-foreground')}>
          {lost
            ? (es ? `Elegiste a ${name(lost)}, que quedó fuera.${canPick ? ' Elige otra vez.' : ''}` : `You had ${name(lost)}, who went out.${canPick ? ' Pick again.' : ''}`)
            : footer}
        </footer>
      )}
    </article>
  );
}

/** The whole bracket at a glance. Read-only; tapping a tie opens its round. */
function TreeView({ rounds, picks, es, onOpen, sides, statusOf, name, slotLabel, teamById }: {
  rounds: Array<{ id: string; es: string; en: string; ties: Tie[] }>; picks: Picks; es: boolean; onOpen: (round: string) => void;
  sides: (n: number) => { home: string | null; away: string | null }; statusOf: (t: Tie) => Status;
  name: (id: string) => string; slotLabel: (ref: string) => string; teamById: Map<string, Team>;
}) {
  return (
    <div className="mt-3 overflow-x-auto pb-2" tabIndex={0} role="region" aria-label={es ? 'Llave completa' : 'Full bracket'}>
      <div className="flex min-w-max">
        {rounds.map((r, col) => (
          <div key={r.id} className="flex w-[172px] flex-col">
            <h2 className="mb-2 pr-6 text-center text-sm font-bold">{es ? r.es : r.en}</h2>
            <div className="flex flex-1 flex-col">
              {r.ties.map((t, i) => {
                const s = sides(t.number), st = statusOf(t);
                const pairs = r.ties.length > 1 && col > 0; // play-off feeds 1:1, later rounds feed 2:1
                return (
                  <div key={t.number} className="relative flex flex-1 items-center py-1.5 pr-6">
                    <button type="button" onClick={() => onOpen(r.id)} className="w-full overflow-hidden rounded-lg border border-border bg-card text-left hover:border-primary/60">
                      {(['home', 'away'] as const).map((side) => {
                        const id = s[side], mine = !!id && picks[t.number] === id;
                        return (
                          <span key={side} className={cn('flex h-8 items-center gap-1.5 px-2 text-[13px] first:border-b first:border-border/70',
                            mine ? (st === 'hit' ? 'bg-amber-500/15 font-bold' : st === 'miss' ? 'bg-destructive/10 line-through' : 'bg-primary/15 font-bold')
                              : 'text-muted-foreground')}>
                            <Crest team={id ? teamById.get(id) : undefined} className="h-4 w-4" />
                            <span className="truncate">{id ? name(id) : slotLabel(side === 'home' ? t.homeRef : t.awayRef)}</span>
                          </span>
                        );
                      })}
                    </button>
                    {r.id !== 'final' && <span aria-hidden className={cn('absolute right-0 w-6 border-border',
                      !pairs ? 'top-1/2 border-t' : i % 2 === 0 ? 'bottom-0 top-1/2 w-3 right-3 border-r border-t' : 'bottom-1/2 top-0 w-3 right-3 border-b border-r')} />}
                    {pairs && i % 2 === 0 && <span aria-hidden className="absolute -bottom-px right-0 w-3 border-t border-border" />}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
