import fs from 'fs';
import path from 'path';
import { Battle, Dex, Pokemon } from 'pokemon-showdown';
import { CellSummary, NashStrategyAction } from './nash.js';

export interface ActivePokemonSummary {
  name: string;
  species?: string;
  hpPct: number;
  hp?: number;
  maxhp?: number;
  status: string | null;
  isMega: boolean;
  types?: string[];
  boosts: Record<string, number>;
}

export interface BoardStateSummary {
  weather: string | null;
  terrain: string | null;
  p1SideConditions: string[];
  p2SideConditions: string[];
  p1Active: ActivePokemonSummary[];
  p2Active: ActivePokemonSummary[];
}

export interface TurnLog {
  turn: number;
  gameValue: number;
  grade?: 'Best' | 'Inaccuracy' | 'Blunder';
  evLoss?: number;
  bestCounterIndex?: number;
  bestCounterLabel?: string;
  opponentProfile?: 'nash' | 'aggressive' | 'safe' | 'greedy';
  thinkMode?: 'fast' | 'deep' | 'ultra';
  nashGameValue?: number;
  nashBestLabel?: string;
  exploitativeGain?: number;
  nashRisk?: number;
  sampledBackPairs?: string[];
  computeMs?: number;
  boardBefore: BoardStateSummary;
  p1Actions: NashStrategyAction[];
  p2Actions: NashStrategyAction[];
  payoffMatrix: number[][];
  cellSummaries: CellSummary[][];
  chosenP1Index: number;
  chosenP2Index: number;
}

export interface FinalPokemonStatus {
  name: string;
  species: string;
  fainted: boolean;
  hp: number;
  maxhp: number;
  hpPct: number;
  types?: string[];
}

export interface FinalMatchSummary {
  winner: 'p1' | 'p2' | 'tie';
  winnerName: string;
  loserName: string;
  p1Remaining: number;
  p2Remaining: number;
  reason: string;
  p1FinalTeam: FinalPokemonStatus[];
  p2FinalTeam: FinalPokemonStatus[];
}

export interface MatchLog {
  matchId: string;
  format: string;
  p1TeamName: string;
  p2TeamName: string;
  winner: 'p1' | 'p2' | 'tie';
  totalTurns: number;
  turns: TurnLog[];
  finalSummary?: FinalMatchSummary;
}

/**
 * Captures a structured summary of the current board state for visualization.
 */
export function captureBoardState(battle: Battle): BoardStateSummary {
  const weatherName = battle.field.weather ? Dex.conditions.get(battle.field.weather).name : null;
  const terrainName = battle.field.terrain ? Dex.conditions.get(battle.field.terrain).name : null;

  const summarizeActive = (pokemons: Pokemon[]): ActivePokemonSummary[] => {
    return pokemons.map(p => {
      if (!p || p.fainted) {
        return {
          name: p ? p.name : 'Fainted',
          hpPct: 0,
          status: null,
          isMega: false,
          boosts: {}
        };
      }

      const hpPct = p.maxhp > 0 ? Math.round((p.hp / p.maxhp) * 100) : 0;
      const isMega = p.species.isMega || (p.transformed && p.species.name.includes('-Mega'));

      // Clean non-zero boosts
      const boosts: Record<string, number> = {};
      if (p.boosts) {
        for (const [k, v] of Object.entries(p.boosts)) {
          if (typeof v === 'number' && v !== 0) boosts[k] = v;
        }
      }

      return {
        name: p.name,
        species: p.species.name,
        hpPct,
        hp: p.hp,
        maxhp: p.maxhp,
        status: p.status || null,
        isMega,
        types: p.getTypes(),
        boosts
      };
    });
  };

  const p1Conditions: string[] = [];
  for (const cond in battle.p1.sideConditions) {
    p1Conditions.push(Dex.conditions.get(cond).name);
  }

  const p2Conditions: string[] = [];
  for (const cond in battle.p2.sideConditions) {
    p2Conditions.push(Dex.conditions.get(cond).name);
  }

  return {
    weather: weatherName,
    terrain: terrainName,
    p1SideConditions: p1Conditions,
    p2SideConditions: p2Conditions,
    p1Active: summarizeActive(battle.p1.active),
    p2Active: summarizeActive(battle.p2.active)
  };
}

export class MatchLogger {
  private log: MatchLog;

  constructor(meta: {
    matchId?: string;
    format?: string;
    p1TeamName?: string;
    p2TeamName?: string;
  }) {
    this.log = {
      matchId: meta.matchId || `match_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      format: meta.format || 'gen9championsvgc2026regmc',
      p1TeamName: meta.p1TeamName || 'Player 1',
      p2TeamName: meta.p2TeamName || 'Player 2',
      winner: 'tie',
      totalTurns: 0,
      turns: []
    };
  }

  addTurn(turnData: TurnLog) {
    this.log.turns.push(turnData);
  }

  finalize(winner: 'p1' | 'p2' | 'tie', totalTurns: number, battle?: any): MatchLog {
    this.log.winner = winner;
    this.log.totalTurns = totalTurns;

    if (battle && battle.p1 && battle.p2) {
      const getTeam = (player: any): FinalPokemonStatus[] => {
        const mons = (player.pokemon || []).slice(0, 4);
        return mons.map((p: any) => ({
          name: p.name || 'Unknown',
          species: p.species?.name || p.name || 'Unknown',
          fainted: !!p.fainted,
          hp: p.hp || 0,
          maxhp: p.maxhp || 100,
          hpPct: p.maxhp > 0 ? Math.round((p.hp / p.maxhp) * 100) : 0,
          types: p.getTypes ? p.getTypes() : []
        }));
      };

      const p1Team = getTeam(battle.p1);
      const p2Team = getTeam(battle.p2);
      const p1Alive = p1Team.filter(p => !p.fainted).length;
      const p2Alive = p2Team.filter(p => !p.fainted).length;

      let reason = '';
      if (winner === 'p1') {
        reason = `All 4 Pokémon on ${this.log.p2TeamName}'s team have fainted (0/4 remaining). ${this.log.p1TeamName} wins with ${p1Alive}/4 Pokémon remaining.`;
      } else if (winner === 'p2') {
        reason = `All 4 Pokémon on ${this.log.p1TeamName}'s team have fainted (0/4 remaining). ${this.log.p2TeamName} wins with ${p2Alive}/4 Pokémon remaining.`;
      } else {
        reason = `Match ended in a tie.`;
      }

      this.log.finalSummary = {
        winner,
        winnerName: winner === 'p1' ? this.log.p1TeamName : winner === 'p2' ? this.log.p2TeamName : 'Tie',
        loserName: winner === 'p1' ? this.log.p2TeamName : winner === 'p2' ? this.log.p1TeamName : 'Tie',
        p1Remaining: p1Alive,
        p2Remaining: p2Alive,
        reason,
        p1FinalTeam: p1Team,
        p2FinalTeam: p2Team
      };
    }

    return this.log;
  }

  getLog(): MatchLog {
    return this.log;
  }

  saveToFile(outputPath: string) {
    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(outputPath, JSON.stringify(this.log, null, 2), 'utf-8');
    console.log(`[Logger] Saved match log to ${outputPath}`);
  }
}
