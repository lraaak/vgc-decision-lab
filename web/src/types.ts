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

export interface CellSummary {
  p1KOs: string[];
  p2KOs: string[];
  score: number;
  notes?: string;
  calcDescs?: string[];
}

export interface NashStrategyAction {
  id: string;
  label: string;
  prob: number;
  ev?: number;
  evLoss?: number;
}

export type TurnGrade = 'Best' | 'Inaccuracy' | 'Blunder';

export type OpponentProfile = 'nash' | 'aggressive' | 'safe' | 'greedy';
export type ThinkMode = 'fast' | 'deep' | 'ultra';

export interface LivePokemonState {
  name: string;
  species: string;
  baseSpecies: string;
  hpPct: number;
  hp: number;
  maxhp: number;
  fainted: boolean;
  status: string | null;
  boosts: Record<'atk' | 'def' | 'spa' | 'spd' | 'spe', number>;
  isMega: boolean;
  canMega: boolean;
  protectedLastTurn: boolean;
  activeSlot: 0 | 1 | null;
  types: string[];
}

export interface LiveFieldState {
  turn: number;
  weather: string | null;
  terrain: string | null;
  trickRoom: boolean;
  p1Tailwind: boolean;
  p2Tailwind: boolean;
  p1Reflect: boolean;
  p1LightScreen: boolean;
  p2Reflect: boolean;
  p2LightScreen: boolean;
}

export interface LiveStateSnapshot {
  turn: number;
  ended: boolean;
  winner: 'p1' | 'p2' | 'tie' | null;
  p1Team: LivePokemonState[];
  p2Team: LivePokemonState[];
  field: LiveFieldState;
  legalP1Actions: { id: string; label: string }[];
  legalP2Actions: { id: string; label: string }[];
}

export interface TurnLog {
  turn: number;
  gameValue: number;
  grade?: TurnGrade;
  evLoss?: number;
  bestCounterIndex?: number;
  bestCounterLabel?: string;
  opponentProfile?: OpponentProfile;
  thinkMode?: ThinkMode;
  nashGameValue?: number;
  nashBestLabel?: string;
  exploitativeGain?: number;
  nashRisk?: number;
  sampledBackPairs?: string[];
  computeMs?: number;
  mlEngine?: {
    engineType?: 'Entity-NNUE' | 'MLP' | 'Heuristic';
    valueActive: boolean;
    policyActive: boolean;
    previewActive?: boolean;
    metaPriorsReplays: number;
    valueSamples: number;
    policySamples: number;
  };
  liveState?: LiveStateSnapshot;
  stepEvents?: { p1KOs: string[]; p2KOs: string[] };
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

export interface MoveData {
  name: string;
  type: string;
  category: string;
  basePower: number;
  accuracy: number | true;
  priority: number;
}

export interface PokemonSetData {
  name: string;
  species: string;
  types?: string[];
  item?: string;
  ability?: string;
  nature: string;
  plusStat?: string;
  minusStat?: string;
  totalSP?: number;
  sp?: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number };
  stats?: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number };
  moves: string[];
  movesData?: MoveData[];
}

export interface TeamsData {
  p1: PokemonSetData[];
  p2: PokemonSetData[];
}

export interface LeadCombo {
  order: string;
  leadIndices: [number, number];
  backIndices: [number, number];
  leadNames: [string, string];
  backNames: [string, string];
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

export interface TeamPreviewRecommendation {
  order: string;
  leadIndices: [number, number];
  backIndices: [number, number];
  leadNames: [string, string];
  backNames: [string, string];
  leftOutNames: string[];
  confidence: number;
  reasons: string[];
}

export interface FullTeamPreviewAdvice {
  usedNeuralModel: boolean;
  computeMs?: number;
  p1Recommendations: TeamPreviewRecommendation[];
  p2PredictedLeads: TeamPreviewRecommendation[];
  mlEngine?: TurnLog['mlEngine'];
}
