import { Battle, Teams } from 'pokemon-showdown';
import fs from 'fs';
import path from 'path';
import {
  evaluateTurnNash,
  solveMatrixWithProfile,
  chooseBestForcedSwitch,
  OpponentProfile,
  ThinkMode
} from './nash.js';
import { generateLegalJointActions, pruneJointActions } from './actions.js';
import { captureBoardState, TurnLog } from './logger.js';
import { loadAndPackTeam } from './pokepaste.js';
import { scoreBackPairWithPriors, getMLModelSummary, getNNUEValueModel, MLModelSummary } from './ml/model-loader.js';
import { scoreOpponentBackPairMatchup } from './ml/team-preview.js';
import { runSimultaneousMCTS } from './ml/mcts.js';

function findProjectRoot(): string {
  const candidates = [
    process.argv[1] ? path.resolve(path.dirname(process.argv[1]), '../..') : '',
    process.cwd(),
    path.resolve(process.cwd(), '..')
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'data/teams/team1.txt'))) {
      return dir;
    }
  }
  return process.cwd();
}

const PROJECT_ROOT = findProjectRoot();

export interface PokemonOverride {
  species: string; // Name or species to match in the brought 4
  hpPct?: number; // 0..100 (0 marks fainted)
  status?: string | null; // 'brn' | 'par' | 'psn' | 'tox' | 'slp' | 'frz' | null
  boosts?: Partial<Record<'atk' | 'def' | 'spa' | 'spd' | 'spe', number>>;
  isMega?: boolean;
  protectedLastTurn?: boolean;
}

export interface FieldOverrides {
  turn?: number;
  weather?: string | null; // 'sandstorm' | 'raindance' | 'sunnyday' | 'snow' | null
  terrain?: string | null; // 'grassyterrain' | 'electricterrain' | 'psychicterrain' | 'mistyterrain' | null
  trickRoom?: boolean;
  p1Tailwind?: boolean;
  p2Tailwind?: boolean;
  p1Reflect?: boolean;
  p1LightScreen?: boolean;
  p2Reflect?: boolean;
  p2LightScreen?: boolean;
}

export interface LiveStateOverrides {
  p1Pokemon?: PokemonOverride[];
  p2Pokemon?: PokemonOverride[];
  field?: FieldOverrides;
}

export interface LiveTurnRequest {
  action?: 'solve' | 'step' | 'init';
  p1TeamPath?: string;
  p2TeamPath?: string;
  p1RawTeam?: string;
  p2RawTeam?: string;
  p1Order: string; // e.g. "1234" (first 2 are current active slots 1 & 2, last 2 are bench)
  p2Order: string; // e.g. "1234" (first 2 are current active slots 1 & 2, last 2 are bench)
  opponentProfile?: OpponentProfile;
  thinkMode?: ThinkMode;
  stateOverrides?: LiveStateOverrides;
  stepMoves?: { p1Choice: string; p2Choice: string };
  history?: { p1Choice: string; p2Choice: string }[];
}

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

function normalizeName(name: string): string {
  return (name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findMatchingMon(side: any, speciesOrName: string): any {
  const target = normalizeName(speciesOrName);
  return (side.pokemon || []).find((p: any) => {
    const n1 = normalizeName(p.name);
    const n2 = normalizeName(p.species?.name);
    const n3 = normalizeName(p.baseSpecies?.name);
    return n1 === target || n2 === target || n3 === target || n2.startsWith(target) || target.startsWith(n3);
  });
}

/**
 * Applies user-entered real-game state overrides (HP %, statuses, stat boosts, Mega state,
 * Protect stall, weather/terrain/Tailwind/Trick Room/screens) directly onto a live Showdown Battle.
 */
export function applyLiveStateOverrides(battle: Battle, overrides?: LiveStateOverrides): void {
  if (!overrides) return;

  const applySideOverrides = (side: any, list?: PokemonOverride[]) => {
    if (!list || list.length === 0) return;

    for (const ov of list) {
      const p = findMatchingMon(side, ov.species);
      if (!p) continue;

      // Mega evolution first so maxhp/stats/ability reflect Mega form
      if (ov.isMega && p.canMegaEvo && !p.species?.isMega) {
        try {
          (battle.actions as any).runMegaEvo(p);
        } catch {}
      }

      // HP & Fainted state
      if (typeof ov.hpPct === 'number') {
        const clamped = Math.max(0, Math.min(100, ov.hpPct));
        if (clamped <= 0) {
          p.hp = 0;
          p.fainted = true;
          p.status = 'fnt' as any;
        } else {
          p.fainted = false;
          p.hp = Math.max(1, Math.round((clamped / 100) * p.maxhp));
          if ((p.status as any) === 'fnt') p.status = '' as any;
        }
      }

      // Status
      if (ov.status !== undefined && !p.fainted) {
        p.status = (ov.status || '') as any;
      }

      // Boosts
      if (ov.boosts && !p.fainted) {
        for (const stat of ['atk', 'def', 'spa', 'spd', 'spe'] as const) {
          if (typeof ov.boosts[stat] === 'number') {
            p.boosts[stat] = Math.max(-6, Math.min(6, ov.boosts[stat]!));
          }
        }
      }

      // Protect stall state (marks that this mon Protected last turn -> 33% odds next turn)
      if (ov.protectedLastTurn && !p.fainted) {
        p.volatiles['stall'] = { id: 'stall', target: p, counter: 2, duration: 2 };
      } else if (ov.protectedLastTurn === false && p.volatiles?.['stall']) {
        delete p.volatiles['stall'];
      }
    }

    side.pokemonLeft = side.pokemon.filter((p: any) => !p.fainted).length;
  };

  applySideOverrides(battle.p1, overrides.p1Pokemon);
  applySideOverrides(battle.p2, overrides.p2Pokemon);

  // Field overrides
  const f = overrides.field;
  if (f) {
    if (typeof f.turn === 'number' && f.turn >= 1) {
      battle.turn = f.turn;
      // If past Turn 1, mark activeTurns >= 2 unless user is specifically on Turn 1
      if (f.turn > 1) {
        for (const side of [battle.p1, battle.p2]) {
          for (const p of side.active) {
            if (p && !p.fainted && p.activeTurns <= 1) {
              p.activeTurns = 2;
            }
          }
        }
      }
    }

    const srcMon = battle.p1.active.find((p: any) => p && !p.fainted) || battle.p1.pokemon[0];

    if (f.weather !== undefined) {
      if (f.weather) battle.field.setWeather(f.weather, srcMon);
      else battle.field.clearWeather();
    }

    if (f.terrain !== undefined) {
      if (f.terrain) battle.field.setTerrain(f.terrain, srcMon);
      else battle.field.clearTerrain();
    }

    if (f.trickRoom !== undefined) {
      if (f.trickRoom) {
        if (!battle.field.pseudoWeather['trickroom']) {
          battle.field.addPseudoWeather('trickroom', srcMon);
        }
      } else if (battle.field.pseudoWeather['trickroom']) {
        battle.field.removePseudoWeather('trickroom');
      }
    }

    const syncSideCond = (side: any, cond: string, enabled?: boolean) => {
      if (enabled === undefined) return;
      const sideSrc = side.active.find((p: any) => p && !p.fainted) || side.pokemon[0];
      if (enabled) {
        if (!side.sideConditions[cond]) side.addSideCondition(cond, sideSrc);
      } else if (side.sideConditions[cond]) {
        side.removeSideCondition(cond);
      }
    };

    syncSideCond(battle.p1, 'tailwind', f.p1Tailwind);
    syncSideCond(battle.p2, 'tailwind', f.p2Tailwind);
    syncSideCond(battle.p1, 'reflect', f.p1Reflect);
    syncSideCond(battle.p1, 'lightscreen', f.p1LightScreen);
    syncSideCond(battle.p2, 'reflect', f.p2Reflect);
    syncSideCond(battle.p2, 'lightscreen', f.p2LightScreen);
  }

  // Regenerate Showdown move requests so fainted conditions, Mega flags, and switch indices stay 100% consistent
  if (!battle.ended && battle.p1.pokemonLeft > 0 && battle.p2.pokemonLeft > 0) {
    try {
      battle.makeRequest('move');
    } catch {}
  }
}

/**
 * Extracts a clean, UI-ready snapshot of all brought Pokémon on both sides, active slots, field conditions,
 * and legal joint actions for the current turn.
 */
export function extractLiveStateSnapshot(battle: Battle): LiveStateSnapshot {
  const serializeSide = (side: any): LivePokemonState[] => {
    return (side.pokemon || []).slice(0, 4).map((p: any) => {
      let activeSlot: 0 | 1 | null = null;
      if (side.active[0] === p && !p.fainted) activeSlot = 0;
      else if (side.active[1] === p && !p.fainted) activeSlot = 1;

      const hpPct = p.fainted || p.maxhp <= 0 ? 0 : Math.round((p.hp / p.maxhp) * 100);
      const isMega = !!(p.species?.isMega || (p.species?.name || '').includes('-Mega'));
      const canMega = !!p.canMegaEvo && !isMega && !side.megaLoaded;

      return {
        name: p.name,
        species: p.species?.name || p.name,
        baseSpecies: p.baseSpecies?.name || p.name,
        hpPct,
        hp: p.hp || 0,
        maxhp: p.maxhp || 100,
        fainted: !!p.fainted,
        status: p.status && p.status !== 'fnt' ? p.status : null,
        boosts: {
          atk: p.boosts?.atk || 0,
          def: p.boosts?.def || 0,
          spa: p.boosts?.spa || 0,
          spd: p.boosts?.spd || 0,
          spe: p.boosts?.spe || 0
        },
        isMega,
        canMega,
        protectedLastTurn: !!p.volatiles?.['stall'],
        activeSlot,
        types: typeof p.getTypes === 'function' ? p.getTypes() : []
      };
    });
  };

  let winner: 'p1' | 'p2' | 'tie' | null = null;
  if (battle.ended) {
    if (battle.winner === battle.p1.name) winner = 'p1';
    else if (battle.winner === battle.p2.name) winner = 'p2';
    else winner = 'tie';
  }

  const legalP1 = !battle.ended && battle.p1.requestState === 'move'
    ? generateLegalJointActions(battle, 'p1').map(a => ({ id: a.id, label: a.label }))
    : [];
  const legalP2 = !battle.ended && battle.p2.requestState === 'move'
    ? generateLegalJointActions(battle, 'p2').map(a => ({ id: a.id, label: a.label }))
    : [];

  return {
    turn: battle.turn,
    ended: battle.ended,
    winner,
    p1Team: serializeSide(battle.p1),
    p2Team: serializeSide(battle.p2),
    field: {
      turn: battle.turn,
      weather: battle.field.weather || null,
      terrain: battle.field.terrain || null,
      trickRoom: !!battle.field.pseudoWeather?.['trickroom'],
      p1Tailwind: !!battle.p1.sideConditions?.['tailwind'],
      p2Tailwind: !!battle.p2.sideConditions?.['tailwind'],
      p1Reflect: !!battle.p1.sideConditions?.['reflect'],
      p1LightScreen: !!battle.p1.sideConditions?.['lightscreen'],
      p2Reflect: !!battle.p2.sideConditions?.['reflect'],
      p2LightScreen: !!battle.p2.sideConditions?.['lightscreen']
    },
    legalP1Actions: legalP1,
    legalP2Actions: legalP2
  };
}

function createTurnBattle(
  p1Packed: string,
  p2Packed: string,
  p1Order: string,
  p2Order: string,
  history?: { p1Choice: string; p2Choice: string }[],
  stateOverrides?: LiveStateOverrides
): Battle {
  const battle = new Battle({
    formatid: 'gen9championsvgc2026regmc',
    p1: { name: 'Player 1', team: p1Packed },
    p2: { name: 'Player 2', team: p2Packed }
  });

  battle.makeChoices(`team ${p1Order}`, `team ${p2Order}`);

  if (history && history.length > 0) {
    for (const step of history) {
      if (battle.ended) break;
      if (battle.p1.requestState === 'move' && battle.p2.requestState === 'move') {
        if (!battle.choose('p1', step.p1Choice)) battle.p1.autoChoose();
        if (!battle.choose('p2', step.p2Choice)) battle.p2.autoChoose();
      }
      // Resolve any forced post-KO switches cleanly
      let guard = 0;
      while (!battle.ended && guard < 4) {
        guard++;
        if (battle.p1.requestState === 'move' && battle.p2.requestState === 'move') break;
        if (battle.p1.requestState === 'switch') {
          const sw = chooseBestForcedSwitch(battle, 'p1');
          if (!battle.choose('p1', sw)) battle.p1.autoChoose();
        }
        if (battle.p2.requestState === 'switch') {
          const sw = chooseBestForcedSwitch(battle, 'p2');
          if (!battle.choose('p2', sw)) battle.p2.autoChoose();
        }
        if (!battle.p1.requestState && !battle.p2.requestState) {
          battle.commitChoices();
        }
      }
    }
  }

  if (stateOverrides) {
    applyLiveStateOverrides(battle, stateOverrides);
  }

  return battle;
}

/**
 * Generates up to 3 highest-probability plausible opponent back-2 orders,
 * weighted by scraped Meta Priors (data/models/meta_priors.json) when available.
 */
function buildPlausibleOpponentOrders(
  p2Order: string,
  rosterNames: string[],
  p1Packed?: string,
  p2Packed?: string
): string[] {
  const teamSize = rosterNames.length || 6;
  const l1 = parseInt(p2Order[0] || '1', 10);
  const l2 = parseInt(p2Order[1] || '2', 10);
  const remaining: number[] = [];
  for (let i = 1; i <= Math.min(6, teamSize); i++) {
    if (i !== l1 && i !== l2) remaining.push(i);
  }
  if (remaining.length < 3) return [p2Order];

  const lead1Name = rosterNames[l1 - 1] || '';
  const lead2Name = rosterNames[l2 - 1] || '';

  // Enumerate all C(remaining, 2) pairs and rank by scraped Meta Priors + matchup vs YOUR 6 Pokémon
  const candidates: Array<{ order: string; weight: number }> = [];
  for (let a = 0; a < remaining.length; a++) {
    for (let b = a + 1; b < remaining.length; b++) {
      const b1 = remaining[a];
      const b2 = remaining[b];
      const weight = (p1Packed && p2Packed)
        ? scoreOpponentBackPairMatchup(p1Packed, p2Packed, l1, l2, b1, b2)
        : scoreBackPairWithPriors(
            lead1Name,
            lead2Name,
            rosterNames[b1 - 1] || '',
            rosterNames[b2 - 1] || ''
          );
      candidates.push({ order: `${l1}${l2}${b1}${b2}`, weight });
    }
  }

  candidates.sort((x, y) => y.weight - x.weight);
  return candidates.slice(0, 3).map(c => c.order);
}

export async function calculateLiveTurn(
  req: LiveTurnRequest
): Promise<TurnLog & { liveState?: LiveStateSnapshot; stepEvents?: { p1KOs: string[]; p2KOs: string[] }; mlEngine?: MLModelSummary }> {
  const startMs = Date.now();
  const opponentProfile: OpponentProfile = req.opponentProfile || 'nash';
  const thinkMode: ThinkMode = req.thinkMode || 'fast';
  const action = req.action || 'solve';

  let p1Packed = '';
  let p2Packed = '';
  let p2RosterNames: string[] = [];

  if (req.p1RawTeam) {
    p1Packed = Teams.pack(Teams.import(req.p1RawTeam));
  } else if (req.p1TeamPath) {
    const t = await loadAndPackTeam(path.resolve(PROJECT_ROOT, req.p1TeamPath));
    p1Packed = t.packed;
  } else {
    const t = await loadAndPackTeam(path.resolve(PROJECT_ROOT, 'data/teams/team1.txt'));
    p1Packed = t.packed;
  }

  if (req.p2RawTeam) {
    const imported = Teams.import(req.p2RawTeam);
    p2Packed = Teams.pack(imported);
    p2RosterNames = (imported || []).map((s: any) => s.species || s.name);
  } else if (req.p2TeamPath) {
    const t = await loadAndPackTeam(path.resolve(PROJECT_ROOT, req.p2TeamPath));
    p2Packed = t.packed;
    p2RosterNames = t.team.map((s: any) => s.species || s.name);
  } else {
    const t = await loadAndPackTeam(path.resolve(PROJECT_ROOT, 'data/teams/team2.txt'));
    p2Packed = t.packed;
    p2RosterNames = t.team.map((s: any) => s.species || s.name);
  }

  // ACTION: 'init' — returns initial live state + legal actions without solving
  if (action === 'init') {
    const battle = createTurnBattle(p1Packed, p2Packed, req.p1Order, req.p2Order, req.history, req.stateOverrides);
    const liveState = extractLiveStateSnapshot(battle);
    return {
      turn: battle.turn,
      gameValue: 0,
      boardBefore: captureBoardState(battle),
      p1Actions: [],
      p2Actions: [],
      payoffMatrix: [],
      cellSummaries: [],
      chosenP1Index: 0,
      chosenP2Index: 0,
      liveState
    };
  }

  // ACTION: 'step' — executes the user's reported moves for this turn in Showdown & returns resulting board state
  if (action === 'step' && req.stepMoves) {
    const battle = createTurnBattle(p1Packed, p2Packed, req.p1Order, req.p2Order, req.history, req.stateOverrides);
    const p1Before = battle.p1.pokemon.map((p: any) => ({ name: p.name, fainted: p.fainted }));
    const p2Before = battle.p2.pokemon.map((p: any) => ({ name: p.name, fainted: p.fainted }));

    if (!battle.ended) {
      if (!battle.choose('p1', req.stepMoves.p1Choice)) battle.p1.autoChoose();
      if (!battle.choose('p2', req.stepMoves.p2Choice)) battle.p2.autoChoose();

      let guard = 0;
      while (!battle.ended && guard < 4) {
        guard++;
        if (battle.p1.requestState === 'move' && battle.p2.requestState === 'move') break;
        if (battle.p1.requestState === 'switch') {
          const sw = chooseBestForcedSwitch(battle, 'p1');
          if (!battle.choose('p1', sw)) battle.p1.autoChoose();
        }
        if (battle.p2.requestState === 'switch') {
          const sw = chooseBestForcedSwitch(battle, 'p2');
          if (!battle.choose('p2', sw)) battle.p2.autoChoose();
        }
        if (!battle.p1.requestState && !battle.p2.requestState) {
          battle.commitChoices();
        }
      }
    }

    const p1KOs: string[] = [];
    const p2KOs: string[] = [];
    battle.p1.pokemon.forEach((p: any, i: number) => {
      if (!p1Before[i]?.fainted && p.fainted) p1KOs.push(p.name);
    });
    battle.p2.pokemon.forEach((p: any, i: number) => {
      if (!p2Before[i]?.fainted && p.fainted) p2KOs.push(p.name);
    });

    const liveState = extractLiveStateSnapshot(battle);
    return {
      turn: battle.turn,
      gameValue: 0,
      boardBefore: captureBoardState(battle),
      p1Actions: [],
      p2Actions: [],
      payoffMatrix: [],
      cellSummaries: [],
      chosenP1Index: 0,
      chosenP2Index: 0,
      liveState,
      stepEvents: { p1KOs, p2KOs }
    };
  }

  // ACTION: 'solve'
  // If user provided explicit mid-game overrides (or fast mode), solve directly on the exact overridden board
  const useMultiWorldBack2 = (thinkMode === 'deep' || thinkMode === 'ultra') && !req.stateOverrides;

  if (!useMultiWorldBack2) {
    const battle = createTurnBattle(p1Packed, p2Packed, req.p1Order, req.p2Order, req.history, req.stateOverrides);
    const boardBefore = captureBoardState(battle);
    const liveState = extractLiveStateSnapshot(battle);

    const isUltra = thinkMode === 'ultra';
    const isDeep = thinkMode === 'deep';
    const nashResult = evaluateTurnNash(battle, {
      kActions: 8,
      rolloutsPerCell: isUltra ? 5 : isDeep ? 5 : 3,
      depth: isUltra ? 3 : 2,
      beamWidth: isUltra ? 5 : isDeep ? 6 : 4,
      depth2K: isUltra ? 3 : isDeep ? 4 : 3,
      depth3Beam: 2,
      depth3K: 3,
      playoutTurns: isUltra ? 2 : isDeep ? 1 : 0,
      deterministic: false,
      opponentProfile
    });

    // In Ultra mode with Stage 4 Entity-NNUE active, blend 48-sim Simultaneous PUCT-MCTS foresight (up to Depth 5)
    let finalNash = nashResult;
    if (isUltra && getNNUEValueModel()) {
      const mctsRes = runSimultaneousMCTS(battle, {
        simulations: 48,
        maxActions: 8,
        maxDepth: 5,
        dirichletEps: 0,
        temperature: 0
      });
      const mctsQById = new Map<string, number>();
      mctsRes.p1Actions.forEach((a, idx) => mctsQById.set(a.id, mctsRes.p1Q[idx]));

      const blendedMatrix = nashResult.payoffMatrix.map((row, i) => {
        const p1Id = nashResult.p1Actions[i]?.id;
        const mQ = p1Id ? mctsQById.get(p1Id) : undefined;
        return row.map(val =>
          mQ !== undefined ? Number((0.75 * val + 0.25 * mQ).toFixed(4)) : val
        );
      });
      const p1Legal = generateLegalJointActions(battle, 'p1');
      const p2Legal = generateLegalJointActions(battle, 'p2');
      const p1Top = pruneJointActions(battle, 'p1', p1Legal, nashResult.p1Actions.length);
      const p2Top = pruneJointActions(battle, 'p2', p2Legal, nashResult.p2Actions.length);
      if (p1Top.length === blendedMatrix.length && p2Top.length === (blendedMatrix[0]?.length || 0)) {
        const reSolved = solveMatrixWithProfile(blendedMatrix, p1Top, p2Top, opponentProfile, false);
        finalNash = {
          ...nashResult,
          ...reSolved,
          payoffMatrix: blendedMatrix,
          cellSummaries: nashResult.cellSummaries.map((row, i) =>
            row.map((cell, j) => ({ ...cell, score: blendedMatrix[i][j] }))
          )
        };
      }
    }

    return {
      turn: battle.turn,
      gameValue: finalNash.gameValue,
      grade: finalNash.grade,
      evLoss: finalNash.evLoss,
      bestCounterIndex: finalNash.bestCounterIndex,
      bestCounterLabel: finalNash.bestCounterLabel,
      opponentProfile,
      thinkMode,
      nashGameValue: finalNash.nashGameValue,
      nashBestLabel: finalNash.nashBestLabel,
      exploitativeGain: finalNash.exploitativeGain,
      nashRisk: finalNash.nashRisk,
      computeMs: Date.now() - startMs,
      mlEngine: getMLModelSummary(),
      boardBefore,
      p1Actions: finalNash.p1Actions,
      p2Actions: finalNash.p2Actions,
      payoffMatrix: finalNash.payoffMatrix,
      cellSummaries: finalNash.cellSummaries,
      chosenP1Index: finalNash.chosenP1Index,
      chosenP2Index: finalNash.chosenP2Index,
      liveState
    };
  }

  // Deep / Ultra Mode on Turn 1 (no explicit overrides): Matchup + Meta-Prior Hidden Back-2 Sampling
  const sampledOrders = buildPlausibleOpponentOrders(req.p2Order, p2RosterNames, p1Packed, p2Packed);
  const sampledBackPairs = sampledOrders.map(ord => {
    const b1 = parseInt(ord[2], 10) - 1;
    const b2 = parseInt(ord[3], 10) - 1;
    return `${p2RosterNames[b1] || `#${b1 + 1}`} + ${p2RosterNames[b2] || `#${b2 + 1}`}`;
  });

  const baseBattle = createTurnBattle(p1Packed, p2Packed, req.p1Order, sampledOrders[0], req.history);
  const boardBefore = captureBoardState(baseBattle);
  const liveState = extractLiveStateSnapshot(baseBattle);

  const isUltra = thinkMode === 'ultra';
  const worldResults = sampledOrders.map(ord => {
    const b = createTurnBattle(p1Packed, p2Packed, req.p1Order, ord, req.history);
    return evaluateTurnNash(b, {
      kActions: 8,
      rolloutsPerCell: isUltra ? 4 : 5,
      depth: isUltra ? 3 : 2,
      beamWidth: isUltra ? 5 : 6,
      depth2K: isUltra ? 3 : 4,
      depth3Beam: 2,
      depth3K: 3,
      playoutTurns: isUltra ? 2 : 1,
      deterministic: false,
      opponentProfile: 'nash'
    });
  });

  const baseWorld = worldResults[0];
  const m = baseWorld.p1Actions.length;
  const n = baseWorld.p2Actions.length;

  const avgMatrix: number[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      const baseP1Id = baseWorld.p1Actions[i].id;
      const baseP2Id = baseWorld.p2Actions[j].id;

      let sum = baseWorld.payoffMatrix[i][j];
      let count = 1;

      for (let w = 1; w < worldResults.length; w++) {
        const wr = worldResults[w];
        const wi = wr.p1Actions.findIndex(a => a.id === baseP1Id);
        if (wi === -1) continue;
        const wj = wr.p2Actions.findIndex(a => a.id === baseP2Id);
        if (wj !== -1) {
          sum += wr.payoffMatrix[wi][wj];
          count++;
        } else {
          let rowEv = 0;
          for (let k = 0; k < wr.p2Actions.length; k++) {
            rowEv += (wr.p2Actions[k].prob || 0) * wr.payoffMatrix[wi][k];
          }
          sum += rowEv;
          count++;
        }
      }

      return Number((sum / count).toFixed(4));
    })
  );

  const baseP1Legal = generateLegalJointActions(baseBattle, 'p1');
  const baseP2Legal = generateLegalJointActions(baseBattle, 'p2');
  const p1TopJoint = pruneJointActions(baseBattle, 'p1', baseP1Legal, 8);
  const p2TopJoint = pruneJointActions(baseBattle, 'p2', baseP2Legal, 8);

  const solved = solveMatrixWithProfile(
    avgMatrix,
    p1TopJoint,
    p2TopJoint,
    opponentProfile,
    false
  );

  const cellSummaries = baseWorld.cellSummaries.map((row, i) =>
    row.map((cell, j) => ({
      ...cell,
      score: avgMatrix[i][j]
    }))
  );

  return {
    turn: baseBattle.turn,
    gameValue: solved.gameValue,
    grade: solved.grade,
    evLoss: solved.evLoss,
    bestCounterIndex: solved.bestCounterIndex,
    bestCounterLabel: solved.bestCounterLabel,
    opponentProfile,
    thinkMode,
    nashGameValue: solved.nashGameValue,
    nashBestLabel: solved.nashBestLabel,
    exploitativeGain: solved.exploitativeGain,
    nashRisk: solved.nashRisk,
    sampledBackPairs,
    computeMs: Date.now() - startMs,
    mlEngine: getMLModelSummary(),
    boardBefore,
    p1Actions: solved.p1Actions,
    p2Actions: solved.p2Actions,
    payoffMatrix: avgMatrix,
    cellSummaries,
    chosenP1Index: solved.chosenP1Index,
    chosenP2Index: solved.chosenP2Index,
    liveState
  };
}

// CLI runner if executed directly
if (process.argv[1] && process.argv[1].includes('live-turn')) {
  let reqPayload: LiveTurnRequest = { p1Order: '1234', p2Order: '1234' };

  const arg2 = process.argv[2];
  if (arg2 && arg2.startsWith('{')) {
    try {
      reqPayload = JSON.parse(arg2);
    } catch {
      reqPayload = { p1Order: '1234', p2Order: '1234' };
    }
  } else {
    reqPayload.p1Order = process.argv[2] || '1234';
    reqPayload.p2Order = process.argv[3] || '1234';
    if (process.argv[4]) {
      try {
        reqPayload.history = JSON.parse(process.argv[4]);
      } catch {}
    }
  }

  calculateLiveTurn(reqPayload).then(res => {
    console.log(JSON.stringify(res));
  }).catch(err => {
    console.error('Error:', err);
    process.exit(1);
  });
}
