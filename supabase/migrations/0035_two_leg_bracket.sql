-- ============================================================
-- 0035 Champions League bracket: two-legged ties (Dec 2026)
--
-- Tree: 8 play-off ties -> 8 R16 -> 4 QF -> 2 SF -> final, matches 145-189.
-- A tie's picks, points and advancer live on its DECIDING match (leg 2).
--
--   * bracket_tie_lock(): a tie locks 15 min before its FIRST leg. The old
--     policies used the deciding match's own kickoff, which for two legs meant
--     you could still pick after watching leg 1.
--   * the WHOLE bracket closes 15 min before the first R16 game (owner decision
--     Dec 22 2026), so nobody can wait and pick the champion before the final.
--     Derived from the real kickoffs, so it follows the fixture list. Play-off
--     ties still close one by one before that.
--   * bracket picks become visible to others tie by tie, once that tie locks.
--     (The old rule waited for bracket_deadline, even for play-off ties that
--     had already been played.)
--   * leg 1 never records an advancer (the ESPN sync stamps the winner of any
--     completed knockout game).
--   * propagate_bracket() also fills leg 1, with home/away swapped.
-- World Cup rows have no tie_number / leg, so their behaviour is unchanged.
-- ============================================================

insert into public.bracket_nodes (tournament_id, match_number, round, home_ref, away_ref, advance_points)
select 'a0000000-0000-4000-8000-000000002627', n, r, h, a, w from (values
  -- each half, top to bottom: the ties feeding seeds 1/2, 7/8, 3/4, 5/6
  (153,'playoff','S15/16','S17/18',4),(154,'playoff','S9/10','S23/24',4),
  (155,'playoff','S13/14','S19/20',4),(156,'playoff','S11/12','S21/22',4),
  (157,'playoff','S15/16','S17/18',4),(158,'playoff','S9/10','S23/24',4),
  (159,'playoff','S13/14','S19/20',4),(160,'playoff','S11/12','S21/22',4),
  (169,'r16','S1/2','W153',8),(170,'r16','S7/8','W154',8),
  (171,'r16','S3/4','W155',8),(172,'r16','S5/6','W156',8),
  (173,'r16','S1/2','W157',8),(174,'r16','S7/8','W158',8),
  (175,'r16','S3/4','W159',8),(176,'r16','S5/6','W160',8),
  (181,'qf','W169','W170',16),(182,'qf','W171','W172',16),
  (183,'qf','W173','W174',16),(184,'qf','W175','W176',16),
  (187,'sf','W181','W182',30),(188,'sf','W183','W184',30),
  (189,'final','W187','W188',55)
) as t(n,r,h,a,w)
on conflict (tournament_id, match_number) do nothing;

-- As in 0031, plus the R16 default when a tournament has no explicit deadline.
-- (The World Cup has one, so it is unaffected.)
create or replace function public.bracket_deadline(p_tournament uuid)
  returns timestamptz language sql stable security definer
  set search_path to 'public','pg_temp' as $$
  select greatest(
    coalesce(
      (select t.bracket_deadline from public.tournaments t where t.id = p_tournament),
      (select min(m.kickoff_at) - interval '15 minutes' from public.matches m
       where m.tournament_id = p_tournament and m.stage::text = 'r16' and not m.is_voided),
      timestamptz 'infinity'),
    coalesce((select o.deadline from public.bracket_deadline_override o
              where o.user_id = auth.uid() and o.tournament_id = p_tournament), timestamptz '-infinity'));
$$;

create or replace function public.bracket_tie_lock(p_match uuid)
  returns timestamptz language sql stable security definer
  set search_path to 'public','pg_temp' as $$
  select least(public.bracket_deadline(m.tournament_id),
               (select min(x.kickoff_at) from public.matches x
                where x.tournament_id = m.tournament_id
                  and (x.id = m.id or x.tie_number = m.tie_number)) - interval '15 minutes')
  from public.matches m where m.id = p_match;
$$;
revoke all on function public.bracket_tie_lock(uuid) from public;
grant execute on function public.bracket_tie_lock(uuid) to authenticated;

drop policy if exists bracket_insert_own on public.bracket_picks;
create policy bracket_insert_own on public.bracket_picks for insert with check (
  user_id = auth.uid() and exists (
    select 1 from public.matches m
    where m.id = match_id and m.stage::text not in ('group','league') and m.is_voided = false
      and m.leg is distinct from 1
      and (public.bracket_fully_unlocked(m.tournament_id) or now() < public.bracket_tie_lock(m.id))));
drop policy if exists bracket_update_own on public.bracket_picks;
create policy bracket_update_own on public.bracket_picks for update
  using (user_id = auth.uid() and exists (
    select 1 from public.matches m
    where m.id = match_id and m.stage::text not in ('group','league') and m.is_voided = false
      and (public.bracket_fully_unlocked(m.tournament_id) or now() < public.bracket_tie_lock(m.id))))
  with check (user_id = auth.uid() and exists (
    select 1 from public.matches m
    where m.id = match_id and m.stage::text not in ('group','league') and m.is_voided = false
      and m.leg is distinct from 1
      and (public.bracket_fully_unlocked(m.tournament_id) or now() < public.bracket_tie_lock(m.id))));
drop policy if exists bracket_select_after_lock on public.bracket_picks;
create policy bracket_select_after_lock on public.bracket_picks for select to authenticated
  using (now() >= public.bracket_tie_lock(match_id));

-- Same as 0031 except the first line of the body: leg 1 decides nothing.
create or replace function public.derive_ko_advancer()
  returns trigger language plpgsql security definer
  set search_path to 'public','pg_temp' as $$
declare m record; l1 record; agg_home int; agg_away int;
begin
  select stage::text, home_team_id, away_team_id, tournament_id, tie_number, leg
    into m from public.matches where id = NEW.match_id;
  if m.leg = 1 then NEW.advanced_team_id := null; return NEW; end if;
  if NEW.advanced_team_id is not null or NEW.home_score is null or NEW.away_score is null
     or m.home_team_id is null or m.away_team_id is null
     or m.stage not in ('playoff','r32','r16','qf','sf','third_place','final') then
    return NEW;
  end if;
  agg_home := NEW.home_score; agg_away := NEW.away_score;
  if m.leg = 2 then
    select mr.home_score, mr.away_score, x.home_team_id into l1
    from public.matches x join public.match_results mr on mr.match_id = x.id
    where x.tournament_id = m.tournament_id and x.tie_number = m.tie_number and x.leg = 1;
    if not found then return NEW; end if;
    agg_home := agg_home + (case when l1.home_team_id = m.home_team_id then l1.home_score else l1.away_score end);
    agg_away := agg_away + (case when l1.home_team_id = m.away_team_id then l1.home_score else l1.away_score end);
  end if;
  -- Level (penalties): left null; the ESPN sync stamps the winner, or the admin does.
  if agg_home <> agg_away then
    NEW.advanced_team_id := case when agg_home > agg_away then m.home_team_id else m.away_team_id end;
  end if;
  return NEW;
end $$;

create or replace function public.trg_propagate_bracket()
  returns trigger language plpgsql security definer
  set search_path to 'public','pg_temp' as $$
begin
  perform public.propagate_bracket();
  -- leg 1 is the same tie with the sides swapped
  update public.matches a
  set home_team_id = coalesce(a.home_team_id, b.away_team_id),
      away_team_id = coalesce(a.away_team_id, b.home_team_id)
  from public.matches b
  where a.leg = 1 and b.leg = 2
    and b.tournament_id = a.tournament_id and b.tie_number = a.tie_number
    and ((a.home_team_id is null and b.away_team_id is not null)
      or (a.away_team_id is null and b.home_team_id is not null));
  return null;
end $$;
