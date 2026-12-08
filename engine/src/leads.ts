import { Battle, Dex } from 'pokemon-showdown';
import { PokemonSet, loadAndPackTeam } from './pokepaste.js';
import { createBattle, runBattle } from './simulator.js';
import { evaluateTurnNash, solveZeroSumNash } from './nash.js';
import { MatchLogger, MatchLog } from './logger.js';

export interface LeadCombo {
  order: string;               // e.g. "3214"
  leadIndices: [number, number]; // 1-indexed (e.g. [3, 2])
  backIndices: [number, number]; // 1-indexed (e.g. [1, 4])
  leadNames: [string, string]; // [species1, species2]
  backNames: [string, string]; // [species3, species4]
  archetype: string;
  explanation: string;
  gameValue?: number;
  prob?: number;
}

export interface MatchupCellSummary {
  p1LeadIdx: number;
  p2LeadIdx: number;
  turn1GameValue: number;
  winner: 'p1' | 'p2' | 'tie';
  totalTurns: number;
  matchKey: string;
}

export interface FullLeadsAnalysis {
  format: string;
  p1TeamName: string;
  p2TeamName: string;
  p1Roster: string[];
  p2Roster: string[];
  p1TopLeads: LeadCombo[];
  p2TopLeads: LeadCombo[];
  matchupMatrix: MatchupCellSummary[][];
  matches: Record<string, MatchLog>;
}

function normalize(s?: string): string {
  return (s || '').toLowerCase().replace(/[^a-z]/g, '');
}

/**
 * Automatically detects the strategic archetype and tactical reason behind a 2-Pokémon lead pairing.
 */
export function analyzeLeadArchetype(
  mon1: PokemonSet,
  mon2: PokemonSet,
  fullTeam: PokemonSet[]
): { archetype: string; explanation: string } {
  const n1 = mon1.species || mon1.name;
  const n2 = mon2.species || mon2.name;
  const a1 = normalize(mon1.ability);
  const a2 = normalize(mon2.ability);
  const m1 = (mon1.moves || []).map(normalize);
  const m2 = (mon2.moves || []).map(normalize);

  // 1. Weather Cores
  if ((a1 === 'sandstream' && a2 === 'sandrush') || (a2 === 'sandstream' && a1 === 'sandrush')) {
    const sandSetter = a1 === 'sandstream' ? n1 : n2;
    const sweeper = a1 === 'sandrush' ? n1 : n2;
    return {
      archetype: 'Sand Stream + Sand Rush Core',
      explanation: `${sandSetter} summons Sandstorm upon entry, instantly doubling ${sweeper}'s Speed and granting a 1.5x Sp.Def boost for immediate board tempo.`
    };
  }

  if ((a1 === 'drizzle' && a2 === 'swiftswim') || (a2 === 'drizzle' && a1 === 'swiftswim')) {
    const rainSetter = a1 === 'drizzle' ? n1 : n2;
    const sweeper = a1 === 'swiftswim' ? n1 : n2;
    return {
      archetype: 'Drizzle + Swift Swim Hydro Core',
      explanation: `${rainSetter} summons Rain, doubling ${sweeper}'s Speed and powering up Water attacks by 1.5x for overwhelming offensive burst.`
    };
  }

  if ((a1 === 'drought' && (a2 === 'chlorophyll' || a2 === 'protosynthesis')) || (a2 === 'drought' && (a1 === 'chlorophyll' || a1 === 'protosynthesis'))) {
    const sunSetter = a1 === 'drought' ? n1 : n2;
    const sweeper = sunSetter === n1 ? n2 : n1;
    return {
      archetype: 'Drought Sun-Boosted Offense',
      explanation: `${sunSetter} sets Harsh Sunlight, activating ${sweeper}'s speed/attack boosts and powering up Fire STAB attacks.`
    };
  }

  // 2. Intimidate + Offensive Pivot / Anti-Status
  if (a1 === 'intimidate' || a2 === 'intimidate') {
    const intiMon = a1 === 'intimidate' ? n1 : n2;
    const partner = a1 === 'intimidate' ? n2 : n1;
    const partnerAbility = a1 === 'intimidate' ? a2 : a1;

    if (partnerAbility === 'goodasgold') {
      return {
        archetype: 'Intimidate & Good as Gold Cover',
        explanation: `${intiMon} applies Turn-1 Intimidate to soften physical threats, while ${partner}'s Good as Gold prevents opposing Spore, Taunt, or Thunder Wave status.`
      };
    }

    return {
      archetype: 'Intimidate Physical Control',
      explanation: `${intiMon} enters with Intimidate to cut both opposing physical attackers by -1 Attack, creating defensive security for ${partner} to operate.`
    };
  }

  // 3. Double Fake Out or Single Fake Out Control
  if (m1.includes('fakeout') && m2.includes('fakeout')) {
    return {
      archetype: 'Double Fake Out Pressure',
      explanation: `${n1} and ${n2} both threaten priority Fake Out on Turn 1, giving complete positional flexibility to flinch either opposing slot and claim momentum.`
    };
  }

  if (m1.includes('fakeout') || m2.includes('fakeout')) {
    const foMon = m1.includes('fakeout') ? n1 : n2;
    const partner = foMon === n1 ? n2 : n1;
    return {
      archetype: 'Fake Out Tempo & Position Control',
      explanation: `${foMon} threatens immediate Turn-1 flinch pressure with Fake Out, disabling an opposing threat while ${partner} attacks or sets up.`
    };
  }

  // 4. Redirection + Setup / Anchor
  if (m1.includes('ragepowder') || m2.includes('ragepowder') || m1.includes('followme') || m2.includes('followme')) {
    const redir = (m1.includes('ragepowder') || m1.includes('followme')) ? n1 : n2;
    const partner = redir === n1 ? n2 : n1;
    return {
      archetype: 'Redirection & Ally Shielding',
      explanation: `${redir} uses redirection to absorb all single-target attacks, shielding ${partner} from lethal hits and allowing clean setup or offensive execution.`
    };
  }

  // 5. Anti-Intimidate / Stat Punish
  if (a1 === 'defiant' || a2 === 'defiant' || a1 === 'competitive' || a2 === 'competitive') {
    const punishMon = (a1 === 'defiant' || a1 === 'competitive') ? n1 : n2;
    const partner = punishMon === n1 ? n2 : n1;
    return {
      archetype: 'Anti-Intimidate & Stat Punish Core',
      explanation: `${punishMon} heavily punishes opposing Intimidate with instant +2 stat boosts, pairing with ${partner} to turn stat debuffs into lethal momentum.`
    };
  }

  // 6. Tailwind Speed Control
  if (m1.includes('tailwind') || m2.includes('tailwind')) {
    const twMon = m1.includes('tailwind') ? n1 : n2;
    const partner = twMon === n1 ? n2 : n1;
    return {
      archetype: 'Tailwind Speed Control & Offense',
      explanation: `${twMon} sets Tailwind to double your team's Speed for 4 turns, allowing ${partner} to outspeed and take control of the board.`
    };
  }

  // 7. Grassy Surge / Terrain Control
  if (a1 === 'grassysurge' || a2 === 'grassysurge') {
    const terrainMon = a1 === 'grassysurge' ? n1 : n2;
    const partner = terrainMon === n1 ? n2 : n1;
    return {
      archetype: 'Grassy Surge & Priority Control',
      explanation: `${terrainMon} summons Grassy Terrain for passive HP recovery, halving Earthquake/Bulldoze damage and empowering Grassy Glide priority.`
    };
  }

  // 8. Default Dual-Type Synergistic Lead
  return {
    archetype: 'Dual-Type Offensive Synergy',
    explanation: `${n1} and ${n2} combine complementary STAB coverage and defensive resistances to establish strong baseline board control.`
  };
}

/**
 * Generates all candidate 4-mon bring orders with prioritized lead pairs.
 */
export function generateTeamLeads(team: PokemonSet[]): LeadCombo[] {
  const combos: LeadCombo[] = [];
  const n = team.length;

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const mon1 = team[i];
      const mon2 = team[j];

      // Select 2 best remaining back Pokémon
      const remainingIndices = [];
      for (let k = 0; k < n; k++) {
        if (k !== i && k !== j) remainingIndices.push(k);
      }
      const b1 = remainingIndices[0];
      const b2 = remainingIndices[1];

      const order = `${i + 1}${j + 1}${b1 + 1}${b2 + 1}`;
      const { archetype, explanation } = analyzeLeadArchetype(mon1, mon2, team);

      combos.push({
        order,
        leadIndices: [i + 1, j + 1],
        backIndices: [b1 + 1, b2 + 1],
        leadNames: [mon1.species || mon1.name, mon2.species || mon2.name],
        backNames: [team[b1].species || team[b1].name, team[b2].species || team[b2].name],
        archetype,
        explanation
      });
    }
  }

  return combos;
}

export interface AnalyzeLeadsOptions {
  formatId?: string;
  p1Source?: string;
  p2Source?: string;
  topK?: number;
}

/**
 * Performs full Team Preview lead analysis:
 * 1. Evaluates candidate lead combinations for P1 and P2
 * 2. Solves the Lead Game via Zero-Sum Nash Equilibrium
 * 3. Simulates all 3x3 top lead matches
 * 4. Returns unified analysis with full match logs
 */
export async function performLeadsAnalysis(
  p1Path = 'data/teams/team1.txt',
  p2Path = 'data/teams/team2.txt',
  options: AnalyzeLeadsOptions = {}
): Promise<FullLeadsAnalysis> {
  const format = options.formatId || 'gen9championsvgc2026regmc';
  const topK = options.topK || 3;

  const p1Data = await loadAndPackTeam(p1Path);
  const p2Data = await loadAndPackTeam(p2Path);

  const p1Roster = p1Data.team.map(p => p.species || p.name);
  const p2Roster = p2Data.team.map(p => p.species || p.name);

  // Generate candidate leads
  const p1CandidateLeads = generateTeamLeads(p1Data.team);
  const p2CandidateLeads = generateTeamLeads(p2Data.team);

  // Score candidate leads using Turn 1 Nash evaluations against standard leads
  console.log(`Evaluating ${p1CandidateLeads.length} P1 leads vs ${p2CandidateLeads.length} P2 leads...`);

  // Pre-screen to top candidates
  const sampleP2Leads = p2CandidateLeads.slice(0, 6);
  const sampleP1Leads = p1CandidateLeads.slice(0, 6);

  const payoffMatrix: number[][] = [];

  for (let i = 0; i < sampleP1Leads.length; i++) {
    const row: number[] = [];
    const l1 = sampleP1Leads[i];

    for (let j = 0; j < sampleP2Leads.length; j++) {
      const l2 = sampleP2Leads[j];
      const battle = createBattle(p1Data.packed, p2Data.packed, { formatId: format });
      battle.makeChoices(`team ${l1.order}`, `team ${l2.order}`);

      const nashResult = evaluateTurnNash(battle, { kActions: 6, rolloutsPerCell: 1, depth: 1, deterministic: true });
      row.push(nashResult.gameValue);
    }
    payoffMatrix.push(row);
  }

  // Solve Nash Equilibrium on the Lead Game
  const { p, q } = solveZeroSumNash(payoffMatrix);

  // Assign probabilities and rank top K leads
  const rankedP1 = sampleP1Leads.map((lead, idx) => ({
    ...lead,
    prob: Number((p[idx] || 0).toFixed(4)),
    score: Number((payoffMatrix[idx].reduce((a, b) => a + b, 0) / sampleP2Leads.length).toFixed(4))
  })).sort((a, b) => (b.prob || 0) - (a.prob || 0) || (b.score || 0) - (a.score || 0));

  // Compute column averages for P2
  const p2Scores = sampleP2Leads.map((_, colIdx) => {
    let colSum = 0;
    for (let row = 0; row < sampleP1Leads.length; row++) {
      colSum += payoffMatrix[row][colIdx];
    }
    return colSum / sampleP1Leads.length;
  });

  const rankedP2 = sampleP2Leads.map((lead, idx) => ({
    ...lead,
    prob: Number((q[idx] || 0).toFixed(4)),
    // Lower score is better for P2 (since positive is P1 advantage)
    score: Number((-p2Scores[idx]).toFixed(4))
  })).sort((a, b) => (b.prob || 0) - (a.prob || 0) || (b.score || 0) - (a.score || 0));

  const p1TopLeads = rankedP1.slice(0, topK);
  const p2TopLeads = rankedP2.slice(0, topK);

  console.log(`\nSimulating 3x3 Top Lead Matches (${topK * topK} battles)...`);

  const matchupMatrix: MatchupCellSummary[][] = [];
  const matches: Record<string, MatchLog> = {};

  for (let i = 0; i < p1TopLeads.length; i++) {
    const matrixRow: MatchupCellSummary[] = [];
    const lead1 = p1TopLeads[i];

    for (let j = 0; j < p2TopLeads.length; j++) {
      const lead2 = p2TopLeads[j];
      const matchKey = `${i}_${j}`;

      const logger = new MatchLogger({
        format,
        p1TeamName: `P1 Lead (${lead1.leadNames.join(' + ')})`,
        p2TeamName: `P2 Lead (${lead2.leadNames.join(' + ')})`
      });

      const simResult = await runBattle(p1Data.packed, p2Data.packed, {
        formatId: format,
        p1Name: `P1: ${lead1.leadNames.join(' + ')}`,
        p2Name: `P2: ${lead2.leadNames.join(' + ')}`,
        p1Order: lead1.order,
        p2Order: lead2.order,
        logLevel: 'none',
        aiMode: 'nash',
        deterministic: false,
        logger
      });

      const matchLog = logger.finalize(simResult.winner, simResult.turns, simResult.battle);
      matches[matchKey] = matchLog;

      const turn1GameValue = matchLog.turns[0]?.gameValue || 0;

      matrixRow.push({
        p1LeadIdx: i,
        p2LeadIdx: j,
        turn1GameValue,
        winner: simResult.winner,
        totalTurns: simResult.turns,
        matchKey
      });

      console.log(`  Match [P1: ${lead1.leadNames.join('+')}] vs [P2: ${lead2.leadNames.join('+')}] -> Winner: ${simResult.winner.toUpperCase()} in ${simResult.turns} turns (T1 Val: ${turn1GameValue > 0 ? '+' : ''}${turn1GameValue})`);
    }

    matchupMatrix.push(matrixRow);
  }

  return {
    format,
    p1TeamName: 'Player 1',
    p2TeamName: 'Player 2',
    p1Roster,
    p2Roster,
    p1TopLeads,
    p2TopLeads,
    matchupMatrix,
    matches
  };
}
