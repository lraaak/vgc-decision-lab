import { Battle, Dex } from 'pokemon-showdown';
import { JointAction, PRIORITY_MOVES, TACTICAL_MOVES, analyzePokemonStatDrops } from '../actions.js';

export const BOARD_FEATURE_DIM = 48;
export const ACTION_FEATURE_DIM = 18;

const SETUP_MOVES = new Set([
  'nastyplot', 'calmmind', 'swordsdance', 'dragondance', 'bulkup', 'irondefense',
  'tailwind', 'trickroom', 'icywind', 'electroweb'
]);
const PROTECT_MOVES = new Set(['protect', 'detect', 'spikyshield', 'banefulbunker', 'silktrap', 'wideguard']);

function clamp(v: number, min = -10, max = 10): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(min, Math.min(max, v));
}

function getRoleWeight(p: any): number {
  if (!p) return 1.0;
  if (p.canMegaEvo || p.item?.endsWith('ite') || p.baseSpecies?.isMega || p.species?.isMega) return 1.35;
  const atk = p.baseSpecies?.baseStats?.atk || 80;
  const spa = p.baseSpecies?.baseStats?.spa || 80;
  return Math.max(atk, spa) >= 120 ? 1.2 : 1.0;
}

function safeGetStat(mon: any, stat: 'atk' | 'def' | 'spa' | 'spd' | 'spe'): number {
  if (!mon) return 100;
  const base = mon.storedStats?.[stat] ?? mon.baseSpecies?.baseStats?.[stat] ?? 100;
  const stage = mon.boosts?.[stat] || 0;
  const mult = stage >= 0 ? (2 + stage) / 2 : 2 / (2 - stage);
  return Math.max(1, Math.floor(base * mult));
}

function getEffectiveSpeedFast(battle: Battle, p: any): number {
  if (!p || p.fainted) return 0;
  let speed = safeGetStat(p, 'spe');
  if (p.status === 'par') speed *= 0.5;
  if (p.side?.sideConditions?.['tailwind']) speed *= 2;
  const w = battle.field?.weather;
  if (w === 'sandstorm' && p.ability === 'sandrush') speed *= 2;
  if ((w === 'raindance' || w === 'primordialsea') && p.ability === 'swiftswim') speed *= 2;
  if ((w === 'sunnyday' || w === 'desolateland') && p.ability === 'chlorophyll') speed *= 2;
  if ((w === 'snow' || w === 'hail') && p.ability === 'slushrush') speed *= 2;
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

function getFastThreatScore(battle: Battle, sideId: 'p1' | 'p2'): number {
  const mySide = battle[sideId];
  const oppSide = battle[sideId === 'p1' ? 'p2' : 'p1'];
  const isTR = !!battle.field?.pseudoWeather?.['trickroom'];
  const weather = battle.field?.weather;
  const terrain = battle.field?.terrain;

  let total = 0;
  for (const foe of oppSide.active) {
    if (!foe || foe.fainted || foe.hp <= 0) continue;
    const foeSpeed = getEffectiveSpeedFast(battle, foe);
    const foeTypes = typeof foe.getTypes === 'function' ? foe.getTypes() : (foe.types || []);
    let bestOnFoe = 0;

    for (const att of mySide.active) {
      if (!att || att.fainted || att.hp <= 0) continue;
      const mySpeed = getEffectiveSpeedFast(battle, att);
      const myTypes = typeof att.getTypes === 'function' ? att.getTypes() : (att.types || []);

      for (const slot of att.moveSlots || []) {
        if (slot.disabled) continue;
        const move = Dex.moves.get(slot.id);
        if (!move || move.category === 'Status' || move.basePower <= 0) continue;
        if (!Dex.getImmunity(move.type, foeTypes)) continue;
        if (move.type === 'Ground' && (foeTypes.includes('Flying') || foe.ability === 'levitate')) continue;

        const eff = Dex.getEffectiveness(move.type, foeTypes);
        const typeMult = Math.pow(2, eff);
        if (typeMult === 0) continue;

        const isPhys = move.category === 'Physical';
        let atkStat = safeGetStat(att, isPhys ? 'atk' : 'spa');
        let defStat = safeGetStat(foe, isPhys ? 'def' : 'spd');
        if (isPhys && att.status === 'brn') atkStat *= 0.5;
        if (att.item === 'lifeorb') atkStat *= 1.3;
        if (isPhys && att.item === 'choiceband') atkStat *= 1.5;
        if (!isPhys && att.item === 'choicespecs') atkStat *= 1.5;
        if (!isPhys && foe.item === 'assaultvest') defStat *= 1.5;

        const stab = myTypes.includes(move.type) ? (att.ability === 'adaptability' ? 2.0 : 1.5) : 1.0;
        const spread = (move.target === 'allAdjacentFoes' || move.target === 'allAdjacent') ? 0.75 : 1.0;
        let fieldMult = 1.0;
        if (move.type === 'Water' && weather === 'raindance') fieldMult *= 1.5;
        if (move.type === 'Fire' && weather === 'sunnyday') fieldMult *= 1.5;
        if (move.type === 'Grass' && terrain === 'grassyterrain') fieldMult *= 1.3;
        if (move.type === 'Fairy' && (att.ability === 'fairyaura' || foe.ability === 'fairyaura')) fieldMult *= 1.33;
        if (foe.item && RESIST_BERRY_TYPE[foe.item] === move.type && (eff > 0 || move.type === 'Normal')) {
          fieldMult *= 0.5;
        }

        const dmg = (((22 * move.basePower * (atkStat / Math.max(1, defStat))) / 50) + 2)
          * stab * typeMult * spread * fieldMult;
        const effHp = foe.item === 'sitrusberry' && dmg < foe.hp ? foe.hp + foe.maxhp * 0.25 : foe.hp;
        const frac = dmg / Math.max(1, effHp);

        let prio = move.priority || 0;
        if (slot.id === 'grassyglide' && terrain === 'grassyterrain') prio = 1;
        if (slot.id === 'fakeout' && att.activeTurns > 1) continue;
        const movesFirst = prio > 0 || (isTR ? mySpeed < foeSpeed : mySpeed > foeSpeed);

        let val = 0;
        if (frac >= 0.95) val = movesFirst ? 0.35 : 0.15;
        else if (frac >= 0.5) val = movesFirst ? 0.14 : 0.06;
        if (val > bestOnFoe) bestOnFoe = val;
      }
    }
    total += bestOnFoe;
  }
  return total;
}

/**
 * Extracts a fixed 36-dimensional feature vector from any live Showdown Battle state
 * from Player 1's perspective. Shared across self-play, replay training, and live inference.
 */
export function extractBoardFeatures(battle: Battle, heuristicAnchor = 0): number[] {
  const p1 = battle.p1;
  const p2 = battle.p2;

  const p1Mons = (p1.pokemon || []).slice(0, 4);
  const p2Mons = (p2.pokemon || []).slice(0, 4);

  const p1Alive = p1Mons.filter((p: any) => !p.fainted).length;
  const p2Alive = p2Mons.filter((p: any) => !p.fainted).length;

  const p1HpSum = p1Mons.reduce((s: number, p: any) => s + (p.fainted || p.maxhp <= 0 ? 0 : p.hp / p.maxhp), 0);
  const p2HpSum = p2Mons.reduce((s: number, p: any) => s + (p.fainted || p.maxhp <= 0 ? 0 : p.hp / p.maxhp), 0);

  const p1WeightedHp = p1Mons.reduce(
    (s: number, p: any) => s + (p.fainted || p.maxhp <= 0 ? 0 : (p.hp / p.maxhp) * getRoleWeight(p)),
    0
  );
  const p2WeightedHp = p2Mons.reduce(
    (s: number, p: any) => s + (p.fainted || p.maxhp <= 0 ? 0 : (p.hp / p.maxhp) * getRoleWeight(p)),
    0
  );

  // Active slot HP fractions
  const p1A0Hp = p1.active[0] && !p1.active[0].fainted ? p1.active[0].hp / Math.max(1, p1.active[0].maxhp) : 0;
  const p1A1Hp = p1.active[1] && !p1.active[1].fainted ? p1.active[1].hp / Math.max(1, p1.active[1].maxhp) : 0;
  const p2A0Hp = p2.active[0] && !p2.active[0].fainted ? p2.active[0].hp / Math.max(1, p2.active[0].maxhp) : 0;
  const p2A1Hp = p2.active[1] && !p2.active[1].fainted ? p2.active[1].hp / Math.max(1, p2.active[1].maxhp) : 0;

  // Speed control & active speeds
  const p1TW = ((p1.sideConditions['tailwind'] as any)?.duration || 0) / 4;
  const p2TW = ((p2.sideConditions['tailwind'] as any)?.duration || 0) / 4;
  const trDur = ((battle.field.pseudoWeather['trickroom'] as any)?.duration || 0) / 5;

  const p1ActSpeed =
    (getEffectiveSpeedFast(battle, p1.active[0]) + getEffectiveSpeedFast(battle, p1.active[1])) / 400;
  const p2ActSpeed =
    (getEffectiveSpeedFast(battle, p2.active[0]) + getEffectiveSpeedFast(battle, p2.active[1])) / 400;

  // Stat stages on active Pokémon
  const sumActiveBoosts = (side: any) => {
    let offPos = 0;
    let offNeg = 0;
    let speNet = 0;
    let defNet = 0;
    for (const p of side.active) {
      if (!p || p.fainted || !p.boosts) continue;
      const isPhys = (p.baseSpecies?.baseStats?.atk || 0) >= (p.baseSpecies?.baseStats?.spa || 0);
      const prim = isPhys ? (p.boosts.atk || 0) : (p.boosts.spa || 0);
      if (prim > 0) offPos += prim;
      else if (prim < 0) offNeg += -prim;
      speNet += p.boosts.spe || 0;
      defNet += (p.boosts.def || 0) + (p.boosts.spd || 0);
    }
    return { offPos, offNeg, speNet, defNet };
  };

  const b1 = sumActiveBoosts(p1);
  const b2 = sumActiveBoosts(p2);

  // Status counts
  const statusCount = (mons: any[]) =>
    mons.reduce((c, p) => c + (!p.fainted && p.status && p.status !== 'fnt' ? 1 : 0), 0);
  const p1Status = statusCount(p1Mons);
  const p2Status = statusCount(p2Mons);

  // Protect stall counts
  const stallCount = (side: any) =>
    side.active.reduce((c: number, p: any) => c + (p && !p.fainted && p.volatiles?.['stall'] ? 1 : 0), 0);
  const p1Stall = stallCount(p1);
  const p2Stall = stallCount(p2);

  // Weather & Terrain flags
  const w = battle.field.weather || '';
  const t = battle.field.terrain || '';
  const hasWeather = w ? 1 : 0;
  const hasTerrain = t ? 1 : 0;

  // Screens
  const p1Screens = (p1.sideConditions['reflect'] ? 1 : 0) + (p1.sideConditions['lightscreen'] ? 1 : 0);
  const p2Screens = (p2.sideConditions['reflect'] ? 1 : 0) + (p2.sideConditions['lightscreen'] ? 1 : 0);

  // Mega economy
  const p1MegaAvail = !p1.megaLoaded && p1Mons.some((p: any) => !p.fainted && p.canMegaEvo) ? 1 : 0;
  const p2MegaAvail = !p2.megaLoaded && p2Mons.some((p: any) => !p.fainted && p.canMegaEvo) ? 1 : 0;

  // Active threats
  const p1Threat = getFastThreatScore(battle, 'p1');
  const p2Threat = getFastThreatScore(battle, 'p2');

  const turnNorm = Math.min(1.0, (battle.turn || 1) / 12);

  // Trick Room speed inversion: when TR is active, slower active speed is an advantage!
  const effSpeedDiff = trDur > 0 ? -(p1ActSpeed - p2ActSpeed) : (p1ActSpeed - p2ActSpeed);

  // Stage 3 high-signal VGC tactical features (indices 36..47)
  const getBenchMons = (side: any) =>
    (side.pokemon || []).slice(0, 4).filter((p: any) => !p.fainted && !p.isActive);

  const p1Bench = getBenchMons(p1);
  const p2Bench = getBenchMons(p2);

  const hasIntimidateBench = (bench: any[]) =>
    bench.some((p: any) => p.ability === 'intimidate') ? 1 : 0;
  const p1IntimBench = hasIntimidateBench(p1Bench);
  const p2IntimBench = hasIntimidateBench(p2Bench);

  const hasFakeOutReady = (side: any) =>
    side.active.some((p: any) => p && !p.fainted && (p.activeTurns || 0) <= 1 && (p.moveSlots || []).some((m: any) => m.id === 'fakeout' && !m.disabled)) ? 1 : 0;
  const p1FakeOut = hasFakeOutReady(p1);
  const p2FakeOut = hasFakeOutReady(p2);

  const hasSashIntact = (mons: any[]) =>
    mons.some((p: any) => !p.fainted && p.item === 'focussash' && p.hp === p.maxhp) ? 1 : 0;
  const p1Sash = hasSashIntact(p1Mons);
  const p2Sash = hasSashIntact(p2Mons);

  const hasActiveMega = (side: any) =>
    side.active.some((p: any) => p && !p.fainted && (p.species?.isMega || p.baseSpecies?.isMega || (p.species?.name || '').includes('-Mega'))) ? 1 : 0;
  const p1ActiveMega = hasActiveMega(p1);
  const p2ActiveMega = hasActiveMega(p2);

  // Bench-to-Active Type Coverage: how well alive bench threatens opponent's active Pokémon
  const calcBenchCoverage = (bench: any[], foeActives: any[]): number => {
    const aliveFoes = foeActives.filter((f: any) => f && !f.fainted);
    if (bench.length === 0 || aliveFoes.length === 0) return 0;
    let total = 0;
    for (const bm of bench) {
      const bmTypes: string[] = typeof bm.getTypes === 'function' ? bm.getTypes() : (bm.types || []);
      let bestMatchup = 0;
      for (const foe of aliveFoes) {
        const foeTypes: string[] = typeof foe.getTypes === 'function' ? foe.getTypes() : (foe.types || []);
        // Offensive STAB effectiveness of bench mon into active foe
        let offScore = 0;
        for (const t of bmTypes) {
          if (Dex.getImmunity(t, foeTypes)) {
            const eff = Dex.getEffectiveness(t, foeTypes);
            if (eff > 0) offScore = Math.max(offScore, 0.35 * eff);
          }
        }
        // Defensive resistance against active foe's STAB
        let defScore = 0;
        for (const ft of foeTypes) {
          if (!Dex.getImmunity(ft, bmTypes)) defScore += 0.25;
          else {
            const eff = Dex.getEffectiveness(ft, bmTypes);
            if (eff < 0) defScore += 0.15;
            else if (eff > 0) defScore -= 0.15;
          }
        }
        bestMatchup = Math.max(bestMatchup, offScore + defScore);
      }
      total += bestMatchup;
    }
    return clamp(total / 2, -1, 1);
  };

  const p1BenchCov = calcBenchCoverage(p1Bench, p2.active);
  const p2BenchCov = calcBenchCoverage(p2Bench, p1.active);

  // Active priority finisher pressure against weakened foes (<55% HP)
  const calcPriorityPressure = (mySide: any, foeSide: any): number => {
    const terrain = battle.field?.terrain || '';
    const weakFoes = foeSide.active.filter((f: any) => f && !f.fainted && f.hp / Math.max(1, f.maxhp) <= 0.55);
    if (weakFoes.length === 0) return 0;
    let score = 0;
    for (const m of mySide.active) {
      if (!m || m.fainted) continue;
      const hasPrio = (m.moveSlots || []).some((ms: any) => {
        if (ms.disabled) return false;
        const mv = Dex.moves.get(ms.id);
        if (!mv || mv.basePower <= 0) return false;
        if (ms.id === 'fakeout' && (m.activeTurns || 0) > 1) return false;
        if (ms.id === 'grassyglide' && terrain === 'grassyterrain') return true;
        return (mv.priority || 0) > 0;
      });
      if (hasPrio) score += 0.5;
    }
    return Math.min(1, score);
  };

  const prioPressureDiff = calcPriorityPressure(p1, p2) - calcPriorityPressure(p2, p1);
  const benchAliveDiff = (p1Bench.length - p2Bench.length) / 2;

  const feats = [
    p1Alive / 4,                          // 0
    p2Alive / 4,                          // 1
    (p1Alive - p2Alive) / 4,              // 2
    p1HpSum / 4,                          // 3
    p2HpSum / 4,                          // 4
    (p1HpSum - p2HpSum) / 4,              // 5
    (p1WeightedHp - p2WeightedHp) / 4,    // 6
    p1A0Hp,                               // 7
    p1A1Hp,                               // 8
    p2A0Hp,                               // 9
    p2A1Hp,                               // 10
    p1TW,                                 // 11
    p2TW,                                 // 12
    trDur,                                // 13
    effSpeedDiff,                         // 14 (Trick Room aware!)
    (b1.offPos - b2.offPos) / 4,          // 15
    (b1.offNeg - b2.offNeg) / 4,          // 16
    (b1.speNet - b2.speNet) / 4,          // 17
    (b1.defNet - b2.defNet) / 4,          // 18
    (p1Status - p2Status) / 4,            // 19
    p1Stall / 2,                          // 20
    p2Stall / 2,                          // 21
    p1Stall >= 2 ? 1 : 0,                 // 22 (double protect flag P1)
    p2Stall >= 2 ? 1 : 0,                 // 23 (double protect flag P2)
    hasWeather,                           // 24
    hasTerrain,                           // 25
    (p1Screens - p2Screens) / 2,          // 26
    p1MegaAvail - p2MegaAvail,            // 27
    p1Threat,                             // 28
    p2Threat,                             // 29
    p1Threat - p2Threat,                  // 30
    turnNorm,                             // 31
    (p1A0Hp + p1A1Hp) - (p2A0Hp + p2A1Hp),// 32 (active HP advantage)
    p1Alive === 1 ? 1 : 0,                // 33 (endgame desperation P1)
    p2Alive === 1 ? 1 : 0,                // 34 (endgame desperation P2)
    clamp(heuristicAnchor, -1, 1),        // 35 (Stage 1 heuristic residual anchor)
    p1IntimBench,                         // 36 (P1 Intimidate in back)
    p2IntimBench,                         // 37 (P2 Intimidate in back)
    p1FakeOut,                            // 38 (P1 Fake Out live this turn)
    p2FakeOut,                            // 39 (P2 Fake Out live this turn)
    p1Sash,                               // 40 (P1 Focus Sash intact)
    p2Sash,                               // 41 (P2 Focus Sash intact)
    p1ActiveMega,                         // 42 (P1 active Mega on field)
    p2ActiveMega,                         // 43 (P2 active Mega on field)
    p1BenchCov,                           // 44 (P1 bench-to-active type coverage)
    p2BenchCov,                           // 45 (P2 bench-to-active type coverage)
    prioPressureDiff,                     // 46 (Priority finisher differential)
    benchAliveDiff                        // 47 (Alive bench differential)
  ];

  return feats.map(v => clamp(v));
}

/**
 * Exact P1 <-> P2 mirror of the 48-dim board feature vector.
 * Enables zero-sum symmetry augmentation during training and exact
 * antisymmetric inference: V(s) = 0.5 * (f(s) - f(mirror(s))).
 */
export function mirrorBoardFeatures(f: number[]): number[] {
  return [
    f[1],   // 0: p2Alive -> p1Alive
    f[0],   // 1: p1Alive -> p2Alive
    -f[2],  // 2: aliveDiff
    f[4],   // 3: p2HpSum -> p1HpSum
    f[3],   // 4: p1HpSum -> p2HpSum
    -f[5],  // 5: hpDiff
    -f[6],  // 6: weightedHpDiff
    f[9],   // 7: p2A0Hp -> p1A0Hp
    f[10],  // 8: p2A1Hp -> p1A1Hp
    f[7],   // 9: p1A0Hp -> p2A0Hp
    f[8],   // 10: p1A1Hp -> p2A1Hp
    f[12],  // 11: p2TW -> p1TW
    f[11],  // 12: p1TW -> p2TW
    f[13],  // 13: trDur (symmetric)
    -f[14], // 14: effSpeedDiff
    -f[15], // 15: offPos diff
    -f[16], // 16: offNeg diff
    -f[17], // 17: speNet diff
    -f[18], // 18: defNet diff
    -f[19], // 19: status diff
    f[21],  // 20: p2Stall -> p1Stall
    f[20],  // 21: p1Stall -> p2Stall
    f[23],  // 22: p2DoubleProtect -> p1
    f[22],  // 23: p1DoubleProtect -> p2
    f[24],  // 24: hasWeather (symmetric)
    f[25],  // 25: hasTerrain (symmetric)
    -f[26], // 26: screens diff
    -f[27], // 27: megaAvail diff
    f[29],  // 28: p2Threat -> p1Threat
    f[28],  // 29: p1Threat -> p2Threat
    -f[30], // 30: threat diff
    f[31],  // 31: turnNorm (symmetric)
    -f[32], // 32: active HP diff
    f[34],  // 33: p2Alive===1 -> p1
    f[33],  // 34: p1Alive===1 -> p2
    -f[35], // 35: heuristicAnchor
    f[37],  // 36: p2IntimBench -> p1
    f[36],  // 37: p1IntimBench -> p2
    f[39],  // 38: p2FakeOut -> p1
    f[38],  // 39: p1FakeOut -> p2
    f[41],  // 40: p2Sash -> p1
    f[40],  // 41: p1Sash -> p2
    f[43],  // 42: p2ActiveMega -> p1
    f[42],  // 43: p1ActiveMega -> p2
    f[45],  // 44: p2BenchCov -> p1
    f[44],  // 45: p1BenchCov -> p2
    -f[46], // 46: prioPressureDiff
    -f[47]  // 47: benchAliveDiff
  ];
}

/**
 * Extracts a fixed 18-dimensional feature vector describing a candidate joint action
 * for Policy Prior neural scoring in pruneJointActions().
 */
export function extractActionFeatures(
  battle: Battle,
  sideId: 'p1' | 'p2',
  jointAction: JointAction,
  heuristicScore = 0
): number[] {
  const side = battle[sideId];
  const opp = battle[sideId === 'p1' ? 'p2' : 'p1'];

  let numAttacks = 0;
  let numSwitches = 0;
  let numProtects = 0;
  let numSetups = 0;
  let numPriority = 0;
  let usesSuckerPunch = 0;
  let usesMega = 0;
  let usesSpread = 0;
  let maxBasePower = 0;
  let superEffectiveHits = 0;
  let resistedHits = 0;
  let stabHits = 0;
  let resetsStatDrop = 0;
  let intimidateSwitch = 0;
  let consecutiveProtectRisk = 0;
  let usesFakeOut = 0;

  jointAction.slotActions.forEach((sa, sIdx) => {
    const mon = side.active[sIdx];
    if (sa.isMega) usesMega = 1;

    if (sa.type === 'switch') {
      numSwitches++;
      const drops = analyzePokemonStatDrops(mon);
      if (drops.offensiveDrop > 0) resetsStatDrop = 1;
      const incoming = sa.switchIndex ? side.pokemon[sa.switchIndex - 1] : null;
      if (incoming && ['intimidate', 'sandstream', 'drizzle', 'drought', 'grassysurge', 'hospitality'].includes(incoming.ability)) {
        intimidateSwitch = 1;
      }
      return;
    }

    if (sa.type !== 'move' || !sa.moveId) return;
    const id = sa.moveId;
    if (PROTECT_MOVES.has(id)) {
      numProtects++;
      if (mon?.volatiles?.['stall']) consecutiveProtectRisk = 1;
    }
    if (SETUP_MOVES.has(id)) numSetups++;
    if (PRIORITY_MOVES.has(id)) numPriority++;
    if (id === 'suckerpunch') usesSuckerPunch = 1;
    if (id === 'fakeout') usesFakeOut = 1;

    const move = Dex.moves.get(id);
    if (move && move.category !== 'Status' && move.basePower > 0) {
      numAttacks++;
      if (move.basePower > maxBasePower) maxBasePower = move.basePower;
      if (move.target === 'allAdjacentFoes' || move.target === 'allAdjacent') usesSpread = 1;
      if (mon && typeof mon.hasType === 'function' && mon.hasType(move.type)) stabHits++;

      const targetMon = sa.target && sa.target >= 1 ? opp.active[sa.target - 1] : opp.active.find((f: any) => f && !f.fainted);
      if (targetMon && !targetMon.fainted) {
        const tTypes = typeof targetMon.getTypes === 'function' ? targetMon.getTypes() : [];
        if (Dex.getImmunity(move.type, tTypes)) {
          const eff = Dex.getEffectiveness(move.type, tTypes);
          if (eff > 0) superEffectiveHits++;
          else if (eff < 0) resistedHits++;
        }
      }
    }
  });

  const hasTactical = jointAction.slotActions.some(sa => sa.moveId && TACTICAL_MOVES.has(sa.moveId)) ? 1 : 0;

  return [
    numAttacks / 2,                 // 0
    numSwitches / 2,                // 1
    numProtects / 2,                // 2
    numProtects >= 2 ? 1 : 0,       // 3 (double protect)
    numSetups / 2,                  // 4
    numPriority / 2,                // 5
    usesSuckerPunch,                // 6
    usesMega,                       // 7
    usesSpread,                     // 8
    Math.min(1.5, maxBasePower / 120), // 9
    superEffectiveHits / 2,         // 10
    resistedHits / 2,               // 11
    stabHits / 2,                   // 12
    resetsStatDrop,                 // 13
    intimidateSwitch,               // 14
    consecutiveProtectRisk,         // 15
    usesFakeOut || hasTactical ? 1 : 0, // 16
    clamp(heuristicScore / 300, -2, 2)  // 17 (Stage 1 heuristic anchor)
  ];
}
