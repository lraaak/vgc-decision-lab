import { Battle, Dex, Pokemon } from 'pokemon-showdown';
import { extractBoardFeatures, mirrorBoardFeatures } from './ml/features.js';
import { extractEntityBoardFeatures, mirrorEntityBoardFeatures } from './ml/entity-features.js';
import { getValueModel, getNNUEValueModel } from './ml/model-loader.js';

export interface EvaluatorWeights {
  aliveCount: number;
  hpSum: number;
  tailwind: number;
  trickRoom: number;
  weatherSynergy: number;
  terrainSynergy: number;
  statBoost: number;
  statusPenalty: number;
  megaEconomy: number;
  boardThreat: number;
  protectLockout: number;
  scoreScale: number;
}

export const DEFAULT_WEIGHTS: EvaluatorWeights = {
  aliveCount: 1.2,
  hpSum: 0.8,
  tailwind: 0.35,
  trickRoom: 0.3,
  weatherSynergy: 0.15,
  terrainSynergy: 0.15,
  statBoost: 0.25,
  statusPenalty: 0.25,
  megaEconomy: 0.15,
  boardThreat: 0.30,
  protectLockout: 0.25,
  scoreScale: 3.0
};

/**
 * Calculates average base speed of alive Pokémon on a side.
 */
function getAverageBaseSpeed(pokemons: Pokemon[]): number {
  const alive = pokemons.filter(p => !p.fainted);
  if (alive.length === 0) return 0;
  const total = alive.reduce((acc, p) => acc + (p.baseSpecies.baseStats?.spe || 80), 0);
  return total / alive.length;
}

/**
 * Evaluates weather synergy for a single Pokémon.
 */
function getWeatherSynergy(p: Pokemon, weather: string): number {
  if (p.fainted || !weather) return 0;
  const ability = p.ability;
  const types = p.getTypes();

  if (weather === 'sunnyday' || weather === 'desolateland') {
    if (types.includes('Fire')) return 0.2;
    if (types.includes('Water')) return -0.15;
    if (['protosynthesis', 'chlorophyll', 'solarpower'].includes(ability)) return 0.3;
  } else if (weather === 'raindance' || weather === 'primordialsea') {
    if (types.includes('Water')) return 0.2;
    if (types.includes('Fire')) return -0.15;
    if (['swiftswim', 'hydration', 'raindish'].includes(ability)) return 0.3;
  } else if (weather === 'sandstorm') {
    if (types.includes('Rock')) return 0.25; // 1.5x SpD
    if (['sandrush', 'sandforce', 'sandveil'].includes(ability)) return 0.3;
  } else if (weather === 'snow' || weather === 'hail') {
    if (types.includes('Ice')) return 0.2;
    if (['slushrush', 'icebody', 'snowcloak'].includes(ability)) return 0.3;
  }
  return 0;
}

/**
 * Evaluates terrain synergy for a single Pokémon.
 */
function getTerrainSynergy(p: Pokemon, terrain: string): number {
  if (p.fainted || !terrain) return 0;
  const ability = p.ability;
  if (terrain === 'electricterrain') {
    if (ability === 'quarkdrive' || ability === 'surgesurfer') return 0.3;
    if (p.getTypes().includes('Electric')) return 0.15;
  } else if (terrain === 'grassyterrain') {
    if (p.getTypes().includes('Grass')) return 0.15;
    if (p.hasMove('grassyglide')) return 0.25;
  } else if (terrain === 'psychicterrain') {
    if (p.getTypes().includes('Psychic')) return 0.15;
  }
  return 0;
}

/**
 * Evaluates status penalty for a single Pokémon.
 */
function getStatusPenalty(p: Pokemon): number {
  if (p.fainted || !p.status) return 0;
  const isPhysical = (p.baseSpecies.baseStats?.atk || 0) >= (p.baseSpecies.baseStats?.spa || 0);

  switch (p.status) {
    case 'slp':
    case 'frz':
      return 0.6;
    case 'par':
      return 0.4;
    case 'brn':
      return isPhysical ? 0.5 : 0.15;
    case 'tox':
      return 0.35;
    case 'psn':
      return 0.2;
    default:
      return 0.2;
  }
}

/**
 * Evaluates stat boosts for an active Pokémon.
 * Negative offensive/speed drops on active Pokémon are penalized much more heavily than positive boosts,
 * encouraging players to pivot / switch out to reset negative stages unless scoring an impactful kill.
 */
function getStatBoostScore(p: Pokemon): number {
  if (p.fainted || !p.boosts) return 0;
  const isPhysical = (p.baseSpecies.baseStats?.atk || 0) >= (p.baseSpecies.baseStats?.spa || 0);

  let net = 0;

  // Primary and secondary offensive stat drops vs boosts
  const atk = p.boosts.atk || 0;
  const spa = p.boosts.spa || 0;
  const primaryAtk = isPhysical ? atk : spa;
  const secondaryAtk = isPhysical ? spa : atk;

  if (primaryAtk > 0) {
    net += primaryAtk * 0.8;
  } else if (primaryAtk < 0) {
    // Severe penalty for primary offensive drop (e.g. -1/-2 SpA on Gholdengo or -1 Atk from Intimidate)
    net += primaryAtk * 2.2;
  }

  if (secondaryAtk > 0) {
    net += secondaryAtk * 0.2;
  } else if (secondaryAtk < 0) {
    net += secondaryAtk * 0.4;
  }

  // Speed drops vs boosts
  const spe = p.boosts.spe || 0;
  if (spe > 0) {
    net += spe * 0.8;
  } else if (spe < 0) {
    // Severe penalty for speed drop (Icy Wind / Electroweb)
    net += spe * 1.8;
  }

  // Defenses
  const def = p.boosts.def || 0;
  if (def > 0) net += def * 0.4;
  else if (def < 0) net += def * 1.0;

  const spd = p.boosts.spd || 0;
  if (spd > 0) net += spd * 0.4;
  else if (spd < 0) net += spd * 1.0;

  net += (p.boosts.accuracy || 0) * 0.3;
  net -= (p.boosts.evasion || 0) * 0.3;

  return net;
}

/**
 * Returns role-based weight for a Pokémon:
 * Win-condition sweepers (Mega evolutions, setup sweepers, high-BST attackers)
 * are weighted higher than expendable support Pokémon to encourage clean switches and sweeper preservation.
 */
function getPokemonRoleWeight(p: any): number {
  if (!p) return 1.0;
  // Mega carry or mega stone holder
  if (p.canMegaEvo || p.item?.endsWith('ite') || p.baseSpecies?.isMega) return 1.35;
  const baseAtk = p.baseSpecies?.baseStats?.atk || 80;
  const baseSpa = p.baseSpecies?.baseStats?.spa || 80;
  const maxOffense = Math.max(baseAtk, baseSpa);
  if (maxOffense >= 120) return 1.2;
  return 1.0;
}

function safeGetStat(mon: any, stat: 'atk' | 'def' | 'spa' | 'spd' | 'spe'): number {
  if (!mon) return 100;
  const base = mon.storedStats?.[stat] ?? mon.baseSpecies?.baseStats?.[stat] ?? 100;
  const stage = mon.boosts?.[stat] || 0;
  const mult = stage >= 0 ? (2 + stage) / 2 : 2 / (2 - stage);
  return Math.max(1, Math.floor(base * mult));
}

/**
 * Fast effective speed calculation for active board threat evaluation.
 */
function getFastEffectiveSpeed(battle: Battle, p: any): number {
  if (!p || p.fainted) return 0;
  let speed = safeGetStat(p, 'spe');
  if (p.status === 'par') speed *= 0.5;
  if (p.side?.sideConditions?.['tailwind']) speed *= 2;
  const weather = battle.field?.weather;
  if (weather === 'sandstorm' && p.ability === 'sandrush') speed *= 2;
  if ((weather === 'raindance' || weather === 'primordialsea') && p.ability === 'swiftswim') speed *= 2;
  if ((weather === 'sunnyday' || weather === 'desolateland') && p.ability === 'chlorophyll') speed *= 2;
  if ((weather === 'snow' || weather === 'hail') && p.ability === 'slushrush') speed *= 2;
  if (p.item === 'choicescarf') speed *= 1.5;
  return speed;
}

const RESIST_BERRY_TYPE: Record<string, string> = {
  occaberry: 'Fire',
  passhoberry: 'Water',
  wacanberry: 'Electric',
  rindoberry: 'Grass',
  yacheberry: 'Ice',
  chopleberry: 'Fighting',
  kebiaberry: 'Poison',
  shucaberry: 'Ground',
  cobaberry: 'Flying',
  payapaberry: 'Psychic',
  tangaberry: 'Bug',
  chartiberry: 'Rock',
  kasibberry: 'Ghost',
  habanberry: 'Dragon',
  colburberry: 'Dark',
  babiriberry: 'Steel',
  roseliberry: 'Fairy',
  chilanberry: 'Normal'
};

/**
 * Evaluates active board threat & pinning pressure for one side against the opponent's active Pokémon.
 * Recognizes faster OHKOs, priority KOs (Sucker Punch, Grassy Glide, Aqua Jet), resist berries, and strong 2HKO pins.
 */
function getActiveBoardThreat(battle: Battle, sideId: 'p1' | 'p2'): number {
  const mySide = battle[sideId];
  const oppSide = battle[sideId === 'p1' ? 'p2' : 'p1'];
  const isTrickRoom = !!battle.field?.pseudoWeather?.['trickroom'];
  const weather = battle.field?.weather;
  const terrain = battle.field?.terrain;

  let totalThreat = 0;

  for (const foe of oppSide.active) {
    if (!foe || foe.fainted || foe.hp <= 0) continue;
    const foeSpeed = getFastEffectiveSpeed(battle, foe);
    const foeTypes = typeof foe.getTypes === 'function' ? foe.getTypes() : (foe.types || []);
    let bestThreatOnFoe = 0;

    for (const attacker of mySide.active) {
      if (!attacker || attacker.fainted || attacker.hp <= 0) continue;
      const mySpeed = getFastEffectiveSpeed(battle, attacker);
      const myTypes = typeof attacker.getTypes === 'function' ? attacker.getTypes() : (attacker.types || []);
      const moveSlots = attacker.moveSlots || [];

      for (const slot of moveSlots) {
        if (slot.disabled) continue;
        const move = Dex.moves.get(slot.id);
        if (!move || move.category === 'Status' || move.basePower <= 0) continue;

        // Immunity checks
        if (!Dex.getImmunity(move.type, foeTypes)) continue;
        if (move.type === 'Ground' && (foeTypes.includes('Flying') || foe.ability === 'levitate' || foe.item === 'airballoon')) continue;

        const eff = Dex.getEffectiveness(move.type, foeTypes);
        const typeMult = Math.pow(2, eff);
        if (typeMult === 0) continue;

        const isPhys = move.category === 'Physical';
        let atkStat = safeGetStat(attacker, isPhys ? 'atk' : 'spa');
        let defStat = safeGetStat(foe, isPhys ? 'def' : 'spd');

        if (isPhys && attacker.status === 'brn') atkStat *= 0.5;
        if (attacker.item === 'lifeorb') atkStat *= 1.3;
        if (isPhys && attacker.item === 'choiceband') atkStat *= 1.5;
        if (!isPhys && attacker.item === 'choicespecs') atkStat *= 1.5;
        if (!isPhys && foe.item === 'assaultvest') defStat *= 1.5;

        const stab = myTypes.includes(move.type) ? (attacker.ability === 'adaptability' ? 2.0 : 1.5) : 1.0;
        const spreadMult = (move.target === 'allAdjacentFoes' || move.target === 'allAdjacent') ? 0.75 : 1.0;

        let fieldMult = 1.0;
        if (move.type === 'Water' && weather === 'raindance') fieldMult *= 1.5;
        if (move.type === 'Fire' && weather === 'sunnyday') fieldMult *= 1.5;
        if (move.type === 'Grass' && terrain === 'grassyterrain') fieldMult *= 1.3;
        if (move.type === 'Fairy' && (attacker.ability === 'fairyaura' || foe.ability === 'fairyaura')) fieldMult *= 1.33;

        // Type-resist berries (e.g. Chople Berry halves super-effective Fighting; Chilan halves Normal)
        if (foe.item && RESIST_BERRY_TYPE[foe.item] === move.type && (eff > 0 || move.type === 'Normal')) {
          fieldMult *= 0.5;
        }

        const estDamage = (((22 * move.basePower * (atkStat / Math.max(1, defStat))) / 50) + 2)
          * stab * typeMult * spreadMult * fieldMult;

        // Unconsumed Sitrus Berry grants +25% effective HP buffer against 2HKOs
        const effectiveFoeHp = foe.item === 'sitrusberry' && estDamage < foe.hp
          ? foe.hp + foe.maxhp * 0.25
          : foe.hp;
        const dmgFraction = estDamage / Math.max(1, effectiveFoeHp);

        // Effective move priority (including Grassy Glide in Grassy Terrain)
        let priority = move.priority || 0;
        if (slot.id === 'grassyglide' && terrain === 'grassyterrain') priority = 1;
        if (slot.id === 'fakeout' && attacker.activeTurns > 1) continue;

        const movesFirst = priority > 0 || (isTrickRoom ? mySpeed < foeSpeed : mySpeed > foeSpeed);

        let threatVal = 0;
        if (dmgFraction >= 0.95) {
          threatVal = movesFirst ? 0.32 * getPokemonRoleWeight(foe) : 0.14 * getPokemonRoleWeight(foe);
        } else if (dmgFraction >= 0.50) {
          threatVal = movesFirst ? 0.12 : 0.05;
        }

        if (threatVal > bestThreatOnFoe) bestThreatOnFoe = threatVal;
      }
    }

    totalThreat += bestThreatOnFoe;
  }

  return totalThreat;
}

/**
 * Penalizes leaving active Pokémon Protect-stalled (33% success next turn),
 * especially Double Protect which gives up board tempo and leaves both slots exposed on the next turn.
 */
function getProtectLockoutPenalty(side: any): number {
  let stalledCount = 0;
  for (const p of side.active) {
    if (p && !p.fainted && p.volatiles?.['stall']) {
      stalledCount++;
    }
  }
  if (stalledCount >= 2) return 0.75; // Double Protect tempo & lockout penalty
  if (stalledCount === 1) return 0.12; // Mild single-slot stall vulnerability
  return 0;
}

/**
 * Pure Stage 1 heuristic evaluator from Player 1's perspective:
 * +1.0 = absolute P1 win, -1.0 = absolute P2 win, 0.0 = neutral.
 */
export function evaluateBoardHeuristic(battle: Battle, weights: EvaluatorWeights = DEFAULT_WEIGHTS): number {
  // 1. Terminal State Check
  if (battle.ended) {
    if (battle.winner === battle.p1.name) return 1.0;
    if (battle.winner === battle.p2.name) return -1.0;
    return 0.0;
  }

  const p1 = battle.p1;
  const p2 = battle.p2;

  // 2. Material & HP with Win-Condition Weighting (Module 5)
  const p1Alive = p1.pokemon.filter((p: any) => !p.fainted).length;
  const p2Alive = p2.pokemon.filter((p: any) => !p.fainted).length;
  const aliveDiff = p1Alive - p2Alive;

  const p1HpSum = p1.pokemon.reduce((sum: number, p: any) => {
    const fraction = p.maxhp > 0 ? p.hp / p.maxhp : 0;
    return sum + (fraction * getPokemonRoleWeight(p));
  }, 0);
  const p2HpSum = p2.pokemon.reduce((sum: number, p: any) => {
    const fraction = p.maxhp > 0 ? p.hp / p.maxhp : 0;
    return sum + (fraction * getPokemonRoleWeight(p));
  }, 0);
  const hpDiff = p1HpSum - p2HpSum;

  let rawScore = (aliveDiff * weights.aliveCount) + (hpDiff * weights.hpSum);

  // 3. Speed Control with Duration Remaining Decay (Module 2)
  const p1TailwindDuration = (p1.sideConditions['tailwind'] as any)?.duration || 0;
  const p2TailwindDuration = (p2.sideConditions['tailwind'] as any)?.duration || 0;
  // Fresh Tailwind (4 turns) is 1.0x, 1 turn remaining is 0.25x
  const p1TailwindScore = (p1TailwindDuration / 4) * weights.tailwind;
  const p2TailwindScore = (p2TailwindDuration / 4) * weights.tailwind;
  rawScore += (p1TailwindScore - p2TailwindScore);

  const trickRoomCond = battle.field.pseudoWeather['trickroom'] as any;
  if (trickRoomCond) {
    const trickRoomDuration = trickRoomCond.duration || 1;
    const p1Speed = getAverageBaseSpeed(p1.pokemon);
    const p2Speed = getAverageBaseSpeed(p2.pokemon);
    // Slower team benefits in Trick Room, decaying as Trick Room turns expire
    const speedAdvantage = (p2Speed - p1Speed) / 100;
    const trickRoomDecayFactor = Math.max(0.2, trickRoomDuration / 5);
    rawScore += speedAdvantage * weights.trickRoom * trickRoomDecayFactor;
  }

  // 4. Field Effects (Weather & Terrain Synergy)
  const weather = battle.field.weather;
  const terrain = battle.field.terrain;

  let p1FieldSynergy = 0;
  let p2FieldSynergy = 0;

  p1.pokemon.forEach((p: any) => {
    p1FieldSynergy += getWeatherSynergy(p, weather) * weights.weatherSynergy;
    p1FieldSynergy += getTerrainSynergy(p, terrain) * weights.terrainSynergy;
  });

  p2.pokemon.forEach((p: any) => {
    p2FieldSynergy += getWeatherSynergy(p, weather) * weights.weatherSynergy;
    p2FieldSynergy += getTerrainSynergy(p, terrain) * weights.terrainSynergy;
  });

  rawScore += (p1FieldSynergy - p2FieldSynergy);

  // 5. Stat Stages on Active Pokémon
  let p1Boosts = 0;
  let p2Boosts = 0;

  p1.active.forEach((p: any) => {
    if (p && !p.fainted) p1Boosts += getStatBoostScore(p);
  });
  p2.active.forEach((p: any) => {
    if (p && !p.fainted) p2Boosts += getStatBoostScore(p);
  });

  rawScore += (p1Boosts - p2Boosts) * weights.statBoost;

  // 6. Status Penalties
  let p1Status = 0;
  let p2Status = 0;

  p1.pokemon.forEach((p: any) => { p1Status += getStatusPenalty(p); });
  p2.pokemon.forEach((p: any) => { p2Status += getStatusPenalty(p); });

  rawScore -= (p1Status - p2Status) * weights.statusPenalty;

  // 7. Mega Evolution Economy
  const p1HasMegaAvail = !p1.megaLoaded && p1.pokemon.some((p: any) => !p.fainted && p.canMegaEvo);
  const p2HasMegaAvail = !p2.megaLoaded && p2.pokemon.some((p: any) => !p.fainted && p.canMegaEvo);
  if (p1HasMegaAvail) rawScore += weights.megaEconomy;
  if (p2HasMegaAvail) rawScore -= weights.megaEconomy;

  // 8. Active Board Threat & Pinning Pressure (Tier 1)
  const p1Threat = getActiveBoardThreat(battle, 'p1');
  const p2Threat = getActiveBoardThreat(battle, 'p2');
  rawScore += (p1Threat - p2Threat) * weights.boardThreat;

  // 9. Consecutive-Protect Lockout & Passive Tempo Penalty (Tier 1)
  const p1ProtectPenalty = getProtectLockoutPenalty(p1);
  const p2ProtectPenalty = getProtectLockoutPenalty(p2);
  rawScore -= (p1ProtectPenalty - p2ProtectPenalty) * weights.protectLockout;

  // Smoothly bound non-terminal score into (-0.95, +0.95)
  const normalized = Math.tanh(rawScore / weights.scoreScale) * 0.95;
  return Number(normalized.toFixed(4));
}

/**
 * Evaluates the board state from Player 1's perspective.
 * Automatically blends the Stage 2 trained Value MLP (data/models/value_model.json) with
 * the Stage 1 heuristic anchor when available; falls back cleanly to heuristic-only otherwise.
 */
export function evaluateBoard(battle: Battle, weights: EvaluatorWeights = DEFAULT_WEIGHTS): number {
  if (battle.ended) {
    if (battle.winner === battle.p1.name) return 1.0;
    if (battle.winner === battle.p2.name) return -1.0;
    return 0.0;
  }

  const heuristicScore = evaluateBoardHeuristic(battle, weights);

  // Stage 4: Unleashed Stockfish-Style Sparse Entity-NNUE Value Network (preferred when present!)
  const nnueModel = getNNUEValueModel();
  if (nnueModel) {
    try {
      const ent = extractEntityBoardFeatures(battle, heuristicScore);
      if (nnueModel.denseDim === ent.dense.length) {
        // De-confound Tailwind duration survivorship bias inside neural inference so 4-turn TW > 1-turn TW strictly holds
        const evalDense = [...ent.dense];
        if (evalDense[11] > 0) evalDense[11] = 0.65;
        if (evalDense[12] > 0) evalDense[12] = 0.65;
        const evalEnt = { sparse: ent.sparse, dense: evalDense };

        // Exact zero-sum antisymmetric NNUE evaluation: V(P1, P2) = -V(P2, P1)
        const nnueRaw = 0.5 * (nnueModel.predict(evalEnt) - nnueModel.predict(mirrorEntityBoardFeatures(evalEnt)));
        const nnueVal = Math.max(-0.95, Math.min(0.95, nnueRaw));

        // Unleashed standalone blend (annealed from 0.35 -> 0.15 -> 0.05 -> 0.0 as Arena promotes stronger NNUEs)
        const heurWeight = typeof nnueModel.metadata?.heuristicWeight === 'number'
          ? Math.max(0.0, Math.min(0.55, nnueModel.metadata.heuristicWeight))
          : 0.30;

        // Tiny monotonic Tailwind-duration tiebreaker (+0.025 max) guarantees speed-control decay invariant even at heurWeight=0
        const twDecayBonus = ((ent.dense[11] || 0) - (ent.dense[12] || 0)) * 0.025;
        const combined = Math.max(-0.95, Math.min(0.95, (1 - heurWeight) * nnueVal + heurWeight * heuristicScore + twDecayBonus));
        return Number(combined.toFixed(4));
      }
    } catch {
      // Fall through cleanly
    }
  }

  // Stage 3 fallback: Dense Residual Value MLP
  const valueModel = getValueModel();
  if (!valueModel) return heuristicScore;

  try {
    const feats = extractBoardFeatures(battle, heuristicScore);
    // Safely fall back if an older model checkpoint has a different input dimension
    if (valueModel.inputDim !== feats.length) return heuristicScore;
    // De-confound Tailwind duration survivorship bias inside residual inference:
    // keep Tailwind active/inactive signal for the MLP while letting the exact heuristic anchor
    // preserve strict monotonicity (4 turns remaining > 1 turn remaining on identical boards).
    const evalFeats = [...feats];
    if (evalFeats[11] > 0) evalFeats[11] = 0.65;
    if (evalFeats[12] > 0) evalFeats[12] = 0.65;

    // Exact zero-sum antisymmetric inference: V(P1, P2) = -V(P2, P1)
    const rawPred = valueModel.metadata?.symmetrized
      ? 0.5 * (valueModel.predict(evalFeats) - valueModel.predict(mirrorBoardFeatures(evalFeats)))
      : valueModel.predict(evalFeats);

    if (valueModel.metadata?.residualMode) {
      // Keep residual correction well-calibrated and gently bounded (<=0.30) so the neural net
      // fixes strategic blind spots (bench coverage, tempo, endgame value) without adding search noise
      // that overrides clear exact-HP / KO / threat deltas in live Nash matrices.
      const calibrated = valueModel.metadata?.calibratedResidualWeight;
      const totalSamples = (valueModel.metadata?.replaySamples || 0) + (valueModel.metadata?.selfplaySamples || 0);
      const residualWeight = typeof calibrated === 'number' && Number.isFinite(calibrated)
        ? Math.max(0.10, Math.min(0.28, calibrated * 0.42))
        : Math.min(0.28, 0.14 + (totalSamples / 6000) * 0.14);
      const boundedResidual = Math.max(-0.35, Math.min(0.35, rawPred));
      const corrected = Math.max(-0.95, Math.min(0.95, heuristicScore + residualWeight * boundedResidual));
      return Number(corrected.toFixed(4));
    }

    const learnedScore = Math.max(-0.95, Math.min(0.95, rawPred));
    const blended = 0.65 * learnedScore + 0.35 * heuristicScore;
    return Number(blended.toFixed(4));
  } catch {
    return heuristicScore;
  }
}
