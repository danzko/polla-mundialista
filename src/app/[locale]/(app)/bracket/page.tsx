import * as React from 'react';
import { getBracket, getLeagueBrackets, getTeams, getBonuses, getCurrentTournament } from '@/lib/api';
import { BracketBoard } from './BracketBoard';
import { BracketPreview } from './BracketPreview';
import { UclBracket } from './UclBracket';

export const dynamic = 'force-dynamic';

interface BracketPageProps {
  params: Promise<{ locale: string }>;
}

export default async function BracketPage({ params }: BracketPageProps) {
  const { locale } = await params;
  const [bracket, comparison, teams, bonus, tournament] = await Promise.all([
    getBracket(),
    getLeagueBrackets(),
    getTeams(),
    getBonuses(),
    getCurrentTournament(),
  ]);
  if (tournament.kind !== 'world_cup') {
    // No knockout fixtures until the play-off draw (late January): explain
    // what's coming instead of showing an empty tree.
    return bracket.matches.length === 0
      ? <BracketPreview locale={locale as 'es' | 'en'} />
      : <UclBracket bracket={bracket} comparison={comparison} teams={teams} locale={locale as 'es' | 'en'} />;
  }

  return (
    <div className="py-2">
      <BracketBoard
        initialBracket={bracket}
        comparison={comparison}
        teams={teams}
        bonus={bonus}
        locale={locale as any}
      />
    </div>
  );
}
