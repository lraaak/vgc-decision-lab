import { MatchLog, FinalMatchSummary, FinalPokemonStatus, TeamsData } from '../types';

/**
 * Ensures a match log has a definitive FinalMatchSummary.
 * If not already present in the JSON log, it accurately reconstructs the final fainted states
 * of all 4 brought Pokémon on each side using the turn progression and VGC knockout rules.
 */
export function getOrDeriveFinalSummary(matchLog: MatchLog, teamsData?: TeamsData): FinalMatchSummary {
  if (matchLog.finalSummary) {
    return matchLog.finalSummary;
  }

  const winner = matchLog.winner;
  const p1Name = matchLog.p1TeamName || 'Player 1';
  const p2Name = matchLog.p2TeamName || 'Player 2';
  const totalTurns = matchLog.totalTurns || matchLog.turns?.length || 0;

  // Track all unique Pokémon that appeared for P1 and P2
  const p1BroughtNames = new Set<string>();
  const p2BroughtNames = new Set<string>();
  const p1KOs = new Set<string>();
  const p2KOs = new Set<string>();
  const lastKnownHp: Record<string, number> = {};

  for (const turn of matchLog.turns || []) {
    // Record active Pokémon
    turn.boardBefore?.p1Active?.forEach(p => {
      if (p && p.name && p.name !== 'Fainted') {
        p1BroughtNames.add(p.name);
        lastKnownHp[p.name] = p.hpPct ?? 100;
      }
    });

    turn.boardBefore?.p2Active?.forEach(p => {
      if (p && p.name && p.name !== 'Fainted') {
        p2BroughtNames.add(p.name);
        lastKnownHp[p.name] = p.hpPct ?? 100;
      }
    });

    // Record KOs from the chosen action in this turn
    const chosenSummary = turn.cellSummaries?.[turn.chosenP1Index]?.[turn.chosenP2Index];
    if (chosenSummary) {
      chosenSummary.p1KOs?.forEach(k => p1KOs.add(k));
      chosenSummary.p2KOs?.forEach(k => p2KOs.add(k));
    }
  }

  // Fallback defaults from team roster if fewer than 4 recorded
  const defaultP1 = teamsData?.p1?.map(p => p.name) || ['Gholdengo', 'Excadrill', 'Tyranitar', 'Staraptor'];
  const defaultP2 = teamsData?.p2?.map(p => p.name) || ['Floette-Mega', 'Kingambit', 'Basculegion', 'Rillaboom'];

  const p1List = Array.from(p1BroughtNames);
  for (const name of defaultP1) {
    if (p1List.length >= 4) break;
    if (!p1List.includes(name)) p1List.push(name);
  }

  const p2List = Array.from(p2BroughtNames);
  for (const name of defaultP2) {
    if (p2List.length >= 4) break;
    if (!p2List.includes(name)) p2List.push(name);
  }

  // In VGC, all 4 Pokémon on the losing side are completely fainted when the match ends.
  const p1FinalTeam: FinalPokemonStatus[] = p1List.slice(0, 4).map(name => {
    const isLoser = winner === 'p2';
    const wasKOd = p1KOs.has(name) || isLoser;
    const hpPct = wasKOd ? 0 : (lastKnownHp[name] ?? 100);

    return {
      name,
      species: name,
      fainted: wasKOd || hpPct === 0,
      hp: wasKOd ? 0 : Math.round((hpPct / 100) * 180),
      maxhp: 180,
      hpPct: wasKOd ? 0 : hpPct,
      types: teamsData?.p1?.find(p => p.name === name)?.types
    };
  });

  const p2FinalTeam: FinalPokemonStatus[] = p2List.slice(0, 4).map(name => {
    const isLoser = winner === 'p1';
    const wasKOd = p2KOs.has(name) || isLoser;
    const hpPct = wasKOd ? 0 : (lastKnownHp[name] ?? 100);

    return {
      name,
      species: name,
      fainted: wasKOd || hpPct === 0,
      hp: wasKOd ? 0 : Math.round((hpPct / 100) * 180),
      maxhp: 180,
      hpPct: wasKOd ? 0 : hpPct,
      types: teamsData?.p2?.find(p => p.name === name)?.types
    };
  });

  const p1Alive = p1FinalTeam.filter(p => !p.fainted).length;
  const p2Alive = p2FinalTeam.filter(p => !p.fainted).length;

  let reason = '';
  if (winner === 'p1') {
    reason = `Knockout Victory: All 4 Pokémon on ${p2Name}'s team have fainted (0/4 remaining). ${p1Name} wins in ${totalTurns} turns with ${p1Alive}/4 Pokémon remaining.`;
  } else if (winner === 'p2') {
    reason = `Knockout Victory: All 4 Pokémon on ${p1Name}'s team have fainted (0/4 remaining). ${p2Name} wins in ${totalTurns} turns with ${p2Alive}/4 Pokémon remaining.`;
  } else {
    reason = `Match concluded in a tie after ${totalTurns} turns.`;
  }

  return {
    winner,
    winnerName: winner === 'p1' ? p1Name : winner === 'p2' ? p2Name : 'Tie',
    loserName: winner === 'p1' ? p2Name : winner === 'p2' ? p1Name : 'Tie',
    p1Remaining: p1Alive,
    p2Remaining: p2Alive,
    reason,
    p1FinalTeam,
    p2FinalTeam
  };
}
