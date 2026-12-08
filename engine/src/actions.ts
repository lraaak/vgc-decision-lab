import { Battle, Dex, Pokemon } from 'pokemon-showdown';
import { calculateDamage } from './calc.js';
import { extractActionFeatures } from './ml/features.js';
import { extractEntityActionFeatures } from './ml/entity-features.js';
import { getPolicyModel, getNNUEPolicyModel } from './ml/model-loader.js';

export interface SingleAction {
  type: 'move' | 'switch' | 'pass' | 'team';
  raw: string;
  label: string;
  isMega?: boolean;
  target?: number;
  moveId?: string;
  moveName?: string;
  switchIndex?: number;
}

export interface JointAction {
  id: string; // The choice string sent to battle.choose (e.g. "move 1 1 mega, move 2")
  label: string; // Human-readable label (e.g. "Mega Draco Meteor (+1) + Protect")
  slotActions: SingleAction[];
  score?: number;
}

export const PRIORITY_MOVES = new Set([
  'suckerpunch', 'extremespeed', 'aquajet', 'machpunch', 'bulletpunch',
  'grassyglide', 'shadowsneak', 'iceshard', 'quickattack', 'accelerock',
  'vacuumwave', 'upperhand', 'feint', 'fakeout'
]);

export const TACTICAL_MOVES = new Set([
  'protect', 'detect', 'spikyshield', 'banefulbunker', 'silktrap', 'wideguard', 'quickguard',
  'fakeout', 'tailwind', 'trickroom', 'helpinghand', 'followme', 'ragepowder',
  ...PRIORITY_MOVES
]);

export interface StatDropAnalysis {
  hasDrops: boolean;
  offensiveDrop: number;
  speedDrop: number;
  defensiveDrop: number;
  totalSeverity: number;
}

/**
 * Analyzes whether an active Pokémon has negative stat stages.
 * Offensive stat drops (e.g. -1 SpA on Gholdengo from Make It Rain, or -1 Atk from Intimidate)
 * severely reduce damage output and should normally be reset by switching out unless an impactful kill is available.
 */
export function analyzePokemonStatDrops(pokemon: any): StatDropAnalysis {
  if (!pokemon || pokemon.fainted || !pokemon.boosts) {
    return { hasDrops: false, offensiveDrop: 0, speedDrop: 0, defensiveDrop: 0, totalSeverity: 0 };
  }

  const baseStats = pokemon.baseSpecies?.baseStats || { atk: 100, spa: 100, spe: 100 };
  const isSpecial = (baseStats.spa || 0) >= (baseStats.atk || 0);

  const spaDrop = Math.max(0, -(pokemon.boosts.spa || 0));
  const atkDrop = Math.max(0, -(pokemon.boosts.atk || 0));
  const speDrop = Math.max(0, -(pokemon.boosts.spe || 0));
  const defDrop = Math.max(0, -(pokemon.boosts.def || 0));
  const spdDrop = Math.max(0, -(pokemon.boosts.spd || 0));

  const offensiveDrop = isSpecial ? spaDrop : atkDrop;
  const totalSeverity = (offensiveDrop * 2.5) + (speDrop * 1.5) + (defDrop + spdDrop) * 0.8;

  return {
    hasDrops: totalSeverity > 0,
    offensiveDrop,
    speedDrop: speDrop,
    defensiveDrop: defDrop + spdDrop,
    totalSeverity
  };
}

function safeGetStat(mon: any, stat: 'atk' | 'def' | 'spa' | 'spd' | 'spe'): number {
  if (!mon) return 100;
  const base = mon.storedStats?.[stat] ?? mon.baseSpecies?.baseStats?.[stat] ?? 100;
  const stage = mon.boosts?.[stat] || 0;
  const mult = stage >= 0 ? (2 + stage) / 2 : 2 / (2 - stage);
  return Math.max(1, Math.floor(base * mult));
}

/**
 * Calculates in-battle effective speed considering boosts, paralysis, Tailwind, abilities, and Trick Room.
 */
export function getEffectiveSpeed(battle: Battle, pokemon: any): number {
  if (!pokemon || pokemon.fainted) return 0;

  let speed = safeGetStat(pokemon, 'spe');

  // Status: Paralysis halves speed
  if (pokemon.status === 'par') {
    speed = Math.floor(speed * 0.5);
  }

  // Tailwind (2x)
  const side = pokemon.side;
  if (side?.sideConditions && side.sideConditions['tailwind']) {
    speed *= 2;
  }

  // Abilities
  const weather = battle.field?.weather;
  const ability = pokemon.ability;
  if (weather === 'sandstorm' && ability === 'sandrush') speed *= 2;
  if ((weather === 'raindance' || weather === 'primordialsea') && ability === 'swiftswim') speed *= 2;
  if ((weather === 'sunnyday' || weather === 'desolateland') && ability === 'chlorophyll') speed *= 2;
  if ((weather === 'snow' || weather === 'hail') && ability === 'slushrush') speed *= 2;
  if (battle.field?.terrain === 'electricterrain' && ability === 'surgesurfer') speed *= 2;

  // Choice Scarf
  if (pokemon.item === 'choicescarf') {
    speed = Math.floor(speed * 1.5);
  }

  return speed;
}

/**
 * Fast damage estimation for checking KO thresholds.
 */
export function estimateDamage(attacker: any, defender: any, moveId: string, field: any): number {
  if (!attacker || !defender || defender.fainted) return 0;
  const move = Dex.moves.get(moveId);
  if (!move || move.basePower <= 0) return 0;

  const isSpecial = move.category === 'Special';
  const isPhysical = move.category === 'Physical';
  if (!isSpecial && !isPhysical) return 0;

  const defenderTypes = typeof defender.getTypes === 'function' ? defender.getTypes() : (defender.types || []);
  if (!Dex.getImmunity(move.type, defenderTypes)) {
    return 0;
  }

  const eff = Dex.getEffectiveness(move.type, defenderTypes);
  const typeMultiplier = eff > 0 ? Math.pow(2, eff) : (eff < 0 ? Math.pow(0.5, -eff) : 1);

  const atkStat = safeGetStat(attacker, isSpecial ? 'spa' : 'atk');
  const defStat = safeGetStat(defender, isSpecial ? 'spd' : 'def');

  const hasStab = typeof attacker.hasType === 'function'
    ? attacker.hasType(move.type)
    : (attacker.types?.includes(move.type) || false);
  const stab = hasStab ? 1.5 : 1.0;

  let weatherMult = 1.0;
  const weather = field?.weather;
  if (weather === 'sunnyday' || weather === 'desolateland') {
    if (move.type === 'Fire') weatherMult = 1.5;
    if (move.type === 'Water') weatherMult = 0.5;
  } else if (weather === 'raindance' || weather === 'primordialsea') {
    if (move.type === 'Water') weatherMult = 1.5;
    if (move.type === 'Fire') weatherMult = 0.5;
  }

  const ratio = (atkStat || 100) / Math.max(1, defStat || 100);
  const baseDmg = Math.floor(((22 * move.basePower * ratio) / 50) + 2);
  return Math.floor(baseDmg * stab * typeMultiplier * weatherMult * 0.9);
}

/**
 * Checks if our active Pokémon is threatened by lethal faster attacks or priority moves
 * (e.g. Sucker Punch, Extreme Speed, Ice Shard, or a faster opponent that can KO before we act).
 */
export function isThreatenedByFasterOrPriorityKO(
  battle: Battle,
  sideId: 'p1' | 'p2',
  slotIndex: number,
  movePriority = 0
): { threatened: boolean; threatSource?: string } {
  const side = battle[sideId];
  const otherSideId = sideId === 'p1' ? 'p2' : 'p1';
  const otherSide = battle[otherSideId];

  const activeMon = side.active[slotIndex];
  if (!activeMon || activeMon.fainted) return { threatened: false };

  const ourEffectiveSpeed = getEffectiveSpeed(battle, activeMon);
  const trickRoom = !!battle.field.pseudoWeather['trickroom'];

  for (const foe of otherSide.active) {
    if (!foe || foe.fainted) continue;

    const foeSpeed = getEffectiveSpeed(battle, foe);
    const foeOutspeeds = trickRoom ? foeSpeed < ourEffectiveSpeed : foeSpeed > ourEffectiveSpeed;

    const foeMoves: string[] = foe.moves || [];
    for (const foeMoveId of foeMoves) {
      const moveData = Dex.moves.get(foeMoveId);
      if (!moveData || moveData.basePower <= 0) continue;

      const foePriority = moveData.priority || 0;
      const foeMovesFirst = foePriority > movePriority || (foePriority === movePriority && foeOutspeeds);

      if (foeMovesFirst) {
        let dmg = 0;
        try {
          const calcRes = calculateDamage(foe, activeMon, moveData.name, battle);
          dmg = calcRes.maxDamage;
        } catch {
          dmg = estimateDamage(foe, activeMon, foeMoveId, battle.field);
        }
        if (dmg >= activeMon.hp) {
          return {
            threatened: true,
            threatSource: `${foe.name}'s ${moveData.name} (Priority ${foePriority > 0 ? `+${foePriority}` : '0'})`
          };
        }
      }
    }
  }

  return { threatened: false };
}

/**
 * Checks if a move can score an impactful KO, and critically verifies if it's a "trap kill"
 * where the attacker would be KO'd first by a priority move (like Sucker Punch) or a faster foe.
 */
export function canScoreSafeKill(
  battle: Battle,
  sideId: 'p1' | 'p2',
  slotIndex: number,
  moveId: string,
  targetNum?: number
): { canKill: boolean; isTrap: boolean; threatSource?: string } {
  const side = battle[sideId];
  const otherSideId = sideId === 'p1' ? 'p2' : 'p1';
  const otherSide = battle[otherSideId];

  const activeMon = side.active[slotIndex];
  if (!activeMon || activeMon.fainted) return { canKill: false, isTrap: false };

  const move = Dex.moves.get(moveId);
  if (!move || move.basePower <= 0) return { canKill: false, isTrap: false };

  let targetMon: any = null;
  if (targetNum && targetNum >= 1) {
    targetMon = otherSide.active[targetNum - 1];
  } else if (move.target === 'allAdjacentFoes' || move.target === 'allAdjacent') {
    for (const f of otherSide.active) {
      if (f && !f.fainted) {
        let dmg = 0;
        try {
          const calcRes = calculateDamage(activeMon, f, move.name, battle);
          dmg = calcRes.minDamage * 0.75;
        } catch {
          dmg = estimateDamage(activeMon, f, moveId, battle.field) * 0.75;
        }
        if (dmg >= f.hp) {
          targetMon = f;
          break;
        }
      }
    }
  }

  if (!targetMon || targetMon.fainted) {
    return { canKill: false, isTrap: false };
  }

  let canKill = false;
  try {
    const calcRes = calculateDamage(activeMon, targetMon, move.name, battle);
    canKill = calcRes.maxDamage >= targetMon.hp || calcRes.ohkoChance > 0;
  } catch {
    const estDmg = estimateDamage(activeMon, targetMon, moveId, battle.field);
    canKill = estDmg >= targetMon.hp;
  }

  if (!canKill) {
    return { canKill: false, isTrap: false };
  }

  // Check if our Pokémon will be KO'd before executing this move
  const threat = isThreatenedByFasterOrPriorityKO(battle, sideId, slotIndex, move.priority || 0);

  if (threat.threatened) {
    // Trap Kill: e.g. Gholdengo attempting Shadow Ball into Sucker Punch
    return { canKill: true, isTrap: true, threatSource: threat.threatSource };
  }

  return { canKill: true, isTrap: false };
}

/**
 * Returns all legal joint actions for a side in the current battle state.
 */
export function generateLegalJointActions(battle: Battle, sideId: 'p1' | 'p2', bringOrder = '1234'): JointAction[] {
  const side = battle[sideId];
  const req = side.activeRequest;
  if (!req) return [];

  // 1. Team Preview
  if (req.teamPreview) {
    const defaultBring = bringOrder.slice(0, req.maxChosenTeamSize || 4);
    return [{
      id: `team ${defaultBring}`,
      label: `Bring ${defaultBring}`,
      slotActions: [{ type: 'team', raw: `team ${defaultBring}`, label: `Bring ${defaultBring}` }]
    }];
  }

  // 2. Forced Switch (after KO or switch-out move)
  if (req.forceSwitch) {
    return generateForceSwitchActions(battle, sideId, req);
  }

  // 3. Normal Move Turn
  if (req.active) {
    return generateNormalMoveActions(battle, sideId, req);
  }

  return [];
}

/**
 * Generates joint actions during a forceSwitch phase.
 */
function generateForceSwitchActions(battle: Battle, sideId: 'p1' | 'p2', req: any): JointAction[] {
  const forceSwitch: boolean[] = req.forceSwitch || [];
  const pokemonList: any[] = req.side?.pokemon || [];

  // Bench indices are 1-indexed in Showdown
  const availableBench: { index: number; name: string }[] = [];
  pokemonList.forEach((mon, idx) => {
    if (!mon.active && !mon.condition.endsWith('fnt')) {
      const name = mon.details ? mon.details.split(',')[0].trim() : (mon.ident.split(':')[1] || 'Mon').trim();
      availableBench.push({ index: idx + 1, name });
    }
  });

  const slot0Needs = !!forceSwitch[0];
  const slot1Needs = !!forceSwitch[1];

  // Neither slot needs switch
  if (!slot0Needs && !slot1Needs) {
    return [{ id: 'pass, pass', label: 'Pass + Pass', slotActions: [{ type: 'pass', raw: 'pass', label: 'Pass' }, { type: 'pass', raw: 'pass', label: 'Pass' }] }];
  }

  // Only slot 0 needs switch
  if (slot0Needs && !slot1Needs) {
    if (availableBench.length === 0) {
      return [{ id: 'pass', label: 'Pass', slotActions: [{ type: 'pass', raw: 'pass', label: 'Pass' }] }];
    }
    return availableBench.map(b => ({
      id: `switch ${b.index}`,
      label: `Switch -> ${b.name}`,
      slotActions: [{ type: 'switch', raw: `switch ${b.index}`, label: `Switch -> ${b.name}`, switchIndex: b.index }]
    }));
  }

  // Only slot 1 needs switch
  if (!slot0Needs && slot1Needs) {
    if (availableBench.length === 0) {
      return [{ id: 'pass, pass', label: 'Pass + Pass', slotActions: [{ type: 'pass', raw: 'pass', label: 'Pass' }, { type: 'pass', raw: 'pass', label: 'Pass' }] }];
    }
    return availableBench.map(b => ({
      id: `pass, switch ${b.index}`,
      label: `Pass + Switch -> ${b.name}`,
      slotActions: [
        { type: 'pass', raw: 'pass', label: 'Pass' },
        { type: 'switch', raw: `switch ${b.index}`, label: `Switch -> ${b.name}`, switchIndex: b.index }
      ]
    }));
  }

  // Both slots need switches
  if (slot0Needs && slot1Needs) {
    if (availableBench.length === 0) {
      return [{ id: 'pass, pass', label: 'Pass + Pass', slotActions: [{ type: 'pass', raw: 'pass', label: 'Pass' }, { type: 'pass', raw: 'pass', label: 'Pass' }] }];
    }
    if (availableBench.length === 1) {
      const b = availableBench[0];
      return [{
        id: `switch ${b.index}, pass`,
        label: `Switch -> ${b.name} + Pass`,
        slotActions: [
          { type: 'switch', raw: `switch ${b.index}`, label: `Switch -> ${b.name}`, switchIndex: b.index },
          { type: 'pass', raw: 'pass', label: 'Pass' }
        ]
      }];
    }
    // Permutations of 2 distinct bench Pokémon
    const jointActions: JointAction[] = [];
    for (let i = 0; i < availableBench.length; i++) {
      for (let j = 0; j < availableBench.length; j++) {
        if (i === j) continue;
        const b1 = availableBench[i];
        const b2 = availableBench[j];
        jointActions.push({
          id: `switch ${b1.index}, switch ${b2.index}`,
          label: `Switch -> ${b1.name} + Switch -> ${b2.name}`,
          slotActions: [
            { type: 'switch', raw: `switch ${b1.index}`, label: `Switch -> ${b1.name}`, switchIndex: b1.index },
            { type: 'switch', raw: `switch ${b2.index}`, label: `Switch -> ${b2.name}`, switchIndex: b2.index }
          ]
        });
      }
    }
    return jointActions;
  }

  return [];
}

/**
 * Generates single-slot actions for an active slot on a normal turn.
 */
function getSingleSlotActions(battle: Battle, sideId: 'p1' | 'p2', slotIndex: number, req: any): SingleAction[] {
  const side = battle[sideId];
  const otherSideId = sideId === 'p1' ? 'p2' : 'p1';
  const otherSide = battle[otherSideId];

  const slotData = req.active?.[slotIndex];
  const activeMon = side.active[slotIndex];

  if (!slotData || !activeMon || activeMon.fainted) {
    return [{ type: 'pass', raw: 'pass', label: 'Pass' }];
  }

  const actions: SingleAction[] = [];

  // Check which opponent slots are alive
  const foe0Alive = otherSide.active[0] && !otherSide.active[0].fainted;
  const foe1Alive = otherSide.active[1] && !otherSide.active[1].fainted;
  const foe0Name = otherSide.active[0]?.name || 'Foe 1';
  const foe1Name = otherSide.active[1]?.name || 'Foe 2';

  const canMega = !side.megaLoaded && (slotData.canMegaEvo || false);

  // 1. Move Actions
  const moves: any[] = slotData.moves || [];
  const validMoves = moves.filter((m: any) => !m.disabled);
  const movesToProcess = validMoves.length > 0 ? validMoves : (moves.length > 0 ? [moves[0]] : []);

  movesToProcess.forEach((m: any, mIdx: number) => {
    const moveIndex = moves.indexOf(m) + 1;
    const moveId = m.id;
    const moveName = m.move;
    const targetType = m.target;

    // Module 4: Fake Out constraint: ONLY works on the first turn of active entry (activeTurns === 1)
    if (moveId === 'fakeout' && activeMon.activeTurns > 1) {
      return;
    }

    const generateMoveVariants = (rawBase: string, labelBase: string, targetNum?: number) => {
      // Normal move
      actions.push({
        type: 'move',
        raw: rawBase,
        label: labelBase,
        isMega: false,
        target: targetNum,
        moveId,
        moveName
      });

      // Mega move (if eligible)
      if (canMega) {
        actions.push({
          type: 'move',
          raw: `${rawBase} mega`,
          label: `Mega ${labelBase}`,
          isMega: true,
          target: targetNum,
          moveId,
          moveName
        });
      }
    };

    if (
      targetType === 'self' ||
      targetType === 'allAdjacentFoes' ||
      targetType === 'allAdjacent' ||
      targetType === 'allySide' ||
      targetType === 'foeSide' ||
      targetType === 'all'
    ) {
      // No target required
      generateMoveVariants(`move ${moveIndex}`, moveName);
    } else if (targetType === 'normal' || targetType === 'any' || targetType === 'randomNormal') {
      // Targeted moves against opposing slots
      if (foe0Alive) {
        generateMoveVariants(`move ${moveIndex} 1`, `${moveName} -> ${foe0Name}`, 1);
      }
      if (foe1Alive) {
        generateMoveVariants(`move ${moveIndex} 2`, `${moveName} -> ${foe1Name}`, 2);
      }
      if (!foe0Alive && !foe1Alive) {
        generateMoveVariants(`move ${moveIndex} 1`, `${moveName} -> Foe 1`, 1);
      }
    } else if (targetType === 'adjacentAlly' || targetType === 'adjacentAllyOrSelf') {
      // Target ally (slot -1 or -2)
      const allySlot = slotIndex === 0 ? 2 : 1;
      const allyMon = side.active[slotIndex === 0 ? 1 : 0];
      const allyName = allyMon ? allyMon.name : 'Ally';
      generateMoveVariants(`move ${moveIndex} -${allySlot}`, `${moveName} -> ${allyName}`, -allySlot);
    } else {
      generateMoveVariants(`move ${moveIndex}`, moveName);
    }
  });

  // 2. Switch Actions
  if (!slotData.trapped) {
    const pokemonList: any[] = req.side?.pokemon || [];
    pokemonList.forEach((mon, idx) => {
      if (!mon.active && !mon.condition.endsWith('fnt')) {
        const name = mon.details ? mon.details.split(',')[0].trim() : (mon.ident.split(':')[1] || 'Mon').trim();
        const benchIndex = idx + 1;
        actions.push({
          type: 'switch',
          raw: `switch ${benchIndex}`,
          label: `Switch -> ${name}`,
          switchIndex: benchIndex
        });
      }
    });
  }

  return actions.length > 0 ? actions : [{ type: 'move', raw: 'move 1', label: 'Move 1' }];
}

/**
 * Generates Cartesian product of legal actions for normal move turn.
 */
function generateNormalMoveActions(battle: Battle, sideId: 'p1' | 'p2', req: any): JointAction[] {
  const side = battle[sideId];
  const slot0Alive = side.active[0] && !side.active[0].fainted;
  const slot1Alive = side.active[1] && !side.active[1].fainted;

  const actions0 = slot0Alive ? getSingleSlotActions(battle, sideId, 0, req) : [{ type: 'pass' as const, raw: 'pass', label: 'Pass' }];
  const actions1 = slot1Alive ? getSingleSlotActions(battle, sideId, 1, req) : [{ type: 'pass' as const, raw: 'pass', label: 'Pass' }];

  if (slot0Alive && !slot1Alive) {
    return actions0.map(a => ({
      id: a.raw,
      label: a.label,
      slotActions: [a]
    }));
  }

  if (!slot0Alive && slot1Alive) {
    return actions1.map(a => ({
      id: `pass, ${a.raw}`,
      label: `Pass + ${a.label}`,
      slotActions: [{ type: 'pass', raw: 'pass', label: 'Pass' }, a]
    }));
  }

  if (!slot0Alive && !slot1Alive) {
    return [{ id: 'pass, pass', label: 'Pass + Pass', slotActions: [{ type: 'pass', raw: 'pass', label: 'Pass' }, { type: 'pass', raw: 'pass', label: 'Pass' }] }];
  }

  // Both slots are alive: Cartesian product
  const jointActions: JointAction[] = [];
  for (const a0 of actions0) {
    for (const a1 of actions1) {
      // Rule 1: Cannot switch both slots into the same bench index
      if (a0.type === 'switch' && a1.type === 'switch' && a0.switchIndex === a1.switchIndex) {
        continue;
      }
      // Rule 2: Cannot mega evolve both slots on the same turn
      if (a0.isMega && a1.isMega) {
        continue;
      }

      jointActions.push({
        id: `${a0.raw}, ${a1.raw}`,
        label: `${a0.label} + ${a1.label}`,
        slotActions: [a0, a1]
      });
    }
  }

  return jointActions;
}

/**
 * Evaluates a single-slot action for tactical heuristic scoring.
 * Encapsulates all 5 core VGC mechanics:
 * 1. Redirection & Immunities (Prankster vs Dark, Fake Out vs Ghost, Rage Powder/Follow Me, Ground vs Flying)
 * 2. Speed Control & Duration (Tailwind / Trick Room awareness)
 * 3. Protect Sequencing (Consecutive Protect stall decay penalty, Wide Guard spread protection)
 * 4. Positioning & Pivoting (Intimidate cycling, Hospitality healing, Fake Out turn-1 only)
 * 5. Win Condition Preservation (Sacrificial clean switch, preserving healthy sweepers)
 */
function scoreSingleAction(battle: Battle, sideId: 'p1' | 'p2', slotIndex: number, action: SingleAction): number {
  if (action.type === 'pass') return 0;

  const side = battle[sideId];
  const activeMon = side.active[slotIndex];
  if (!activeMon || activeMon.fainted) return 0;

  const statDropInfo = analyzePokemonStatDrops(activeMon);
  const otherSideId = sideId === 'p1' ? 'p2' : 'p1';
  const otherSide = battle[otherSideId];

  // A. SWITCH ACTION SCORING
  if (action.type === 'switch') {
    let switchScore = 25;

    // Rule 1: Stat drops should always be tried to be reset by switching out
    if (statDropInfo.hasDrops) {
      switchScore += Math.min(85, Math.floor(statDropInfo.totalSeverity * 25));
    }

    // Dodging lethal hits via switch
    const threatIfStayIn = isThreatenedByFasterOrPriorityKO(battle, sideId, slotIndex, 0);
    if (threatIfStayIn.threatened) {
      switchScore += 45;
    }

    // Inspect incoming bench Pokémon
    if (action.switchIndex) {
      const benchMon = side.pokemon[action.switchIndex - 1];
      if (benchMon && !benchMon.fainted) {
        // Module 4: Intimidate Cycling
        const hasIntimidate = benchMon.ability === 'intimidate' || (benchMon as any).baseAbility === 'intimidate';
        if (hasIntimidate) {
          const foes = otherSide.active;
          const hasPhysicalFoe = foes.some((f: any) =>
            f && !f.fainted && ((f.baseSpecies?.baseStats?.atk || 0) >= (f.baseSpecies?.baseStats?.spa || 0))
          );
          if (hasPhysicalFoe) {
            switchScore += 40; // Cycling Intimidate cuts opposing physical damage
          }
        }

        // Module 4: Hospitality Healing (Sinistcha)
        const hasHospitality = benchMon.ability === 'hospitality' || (benchMon as any).baseAbility === 'hospitality';
        if (hasHospitality) {
          const allySlot = slotIndex === 0 ? 1 : 0;
          const allyMon = side.active[allySlot];
          if (allyMon && !allyMon.fainted && allyMon.hp < allyMon.maxhp * 0.75) {
            switchScore += 35; // Hospitality instantly heals damaged ally for 25% max HP
          }
        }

        // Module 5: Win Condition Preservation & Sacrificial Clean Switch
        // If activeMon is heavily weakened (<= 25% HP) and benchMon is a healthy sweeper (> 75% HP):
        // Hard-switching the sweeper into potential incoming lethal fire damages the win condition!
        // It is better to let the support mon absorb the hit and faint, granting a FREE CLEAN SWITCH!
        if (activeMon.hp <= activeMon.maxhp * 0.25 && benchMon.hp > benchMon.maxhp * 0.75) {
          if (threatIfStayIn.threatened) {
            switchScore -= 35; // Avoid hard-switching healthy carry into lethal fire
          }
        }
      }
    }

    return switchScore;
  }

  // B. MOVE ACTION SCORING
  let score = 20;

  if (action.isMega) {
    score += 40; // High priority for Mega Evolution turns
  }

  const moveId = action.moveId;
  if (!moveId) return score;

  const moveData = Dex.moves.get(moveId);
  if (!moveData) return score;

  // Protect / Detect moves (Module 3: Consecutive Protect Decay):
  const isProtectMove = ['protect', 'detect', 'spikyshield', 'banefulbunker', 'silktrap'].includes(moveId);
  if (isProtectMove) {
    // Check if Protect was used on the immediate prior turn (stall volatile in Showdown)
    const hasStallVolatile = !!activeMon.volatiles['stall'];
    if (hasStallVolatile) {
      // Consecutive Protect drops to 33% or 11% success rate! Heavily penalize coinflip gambling
      score -= 70;
      return Math.max(5, score);
    }

    score += 45;
    // When facing lethal priority (e.g. Sucker Punch) or faster lethal threats, Protect is paramount
    const threat = isThreatenedByFasterOrPriorityKO(battle, sideId, slotIndex, 0);
    if (threat.threatened) {
      score += 65; // Protect invalidates Sucker Punch and shields against lethal blows
    }
    return score;
  }

  // Module 3: Wide Guard Mastery (100% success rate, no consecutive stall decay)
  if (moveId === 'wideguard') {
    let wideGuardScore = 40;
    let opposingSpreadMoves = 0;
    for (const foe of otherSide.active) {
      if (!foe || foe.fainted) continue;
      const foeMoves: string[] = foe.moves || [];
      for (const fm of foeMoves) {
        const md = Dex.moves.get(fm);
        if (md && (md.target === 'allAdjacentFoes' || md.target === 'allAdjacent') && md.basePower > 0) {
          opposingSpreadMoves++;
        }
      }
    }
    if (opposingSpreadMoves > 0) {
      wideGuardScore += 35 * Math.min(2, opposingSpreadMoves); // Huge bonus against spread spam
    }
    return wideGuardScore;
  }

  // Module 1: Redirection (Follow Me / Rage Powder)
  if (moveId === 'followme' || moveId === 'ragepowder') {
    let redirScore = 45;
    const allySlot = slotIndex === 0 ? 1 : 0;
    const allyMon = side.active[allySlot];
    if (allyMon && !allyMon.fainted) {
      if (allyMon.hp < allyMon.maxhp * 0.5) {
        redirScore += 40; // Redirecting protects endangered ally
      }
    }
    return redirScore;
  }

  // Tactical / Status / Priority moves (avoid double-counting priority attacks!)
  if (moveData.priority > 0 && moveData.basePower > 0) {
    // Conditional priority (Sucker Punch) can fail into setup/status/Protect, so don't let it completely drown out reliable STAB like Kowtow Cleave
    score += moveId === 'suckerpunch' ? 22 : 32;
  } else if (TACTICAL_MOVES.has(moveId)) {
    score += 40;
  }

  // Module 1: Prankster vs Dark-type immunity
  if (activeMon.ability === 'prankster' && moveData.category === 'Status' && action.target) {
    const targetSlot = action.target - 1;
    const targetMon = otherSide.active[targetSlot];
    if (targetMon && !targetMon.fainted) {
      const targetTypes = typeof targetMon.getTypes === 'function' ? targetMon.getTypes() : targetMon.types;
      if (targetTypes?.includes('Dark')) {
        return 0; // Prankster status moves fail completely against Dark types!
      }
    }
  }

  // Module 1: Fake Out into Ghost-type immunity (unless Scrappy)
  if (moveId === 'fakeout' && action.target && activeMon.ability !== 'scrappy') {
    const targetSlot = action.target - 1;
    const targetMon = otherSide.active[targetSlot];
    if (targetMon && !targetMon.fainted) {
      const targetTypes = typeof targetMon.getTypes === 'function' ? targetMon.getTypes() : targetMon.types;
      if (targetTypes?.includes('Ghost')) {
        return 0; // Fake Out fails on Ghost types!
      }
    }
  }

  const basePower = moveData.basePower || 0;
  if (basePower > 0) {
    const isSpread = moveData.target === 'allAdjacentFoes' || moveData.target === 'allAdjacent';
    if (isSpread) {
      score += 20;
    }

    // Check STAB
    if (typeof activeMon.hasType === 'function' ? activeMon.hasType(moveData.type) : activeMon.types?.includes(moveData.type)) {
      score += 15;
    }

    // Module 1: Type & Ability effectiveness against target
    if (action.target) {
      const targetSlot = action.target - 1;
      const targetMon = otherSide.active[targetSlot];
      if (targetMon && !targetMon.fainted) {
        const targetTypes = typeof targetMon.getTypes === 'function' ? targetMon.getTypes() : targetMon.types;

        // Ground vs Flying / Levitate
        const isTargetLevitating = targetTypes?.includes('Flying') || targetMon.ability === 'levitate' || targetMon.item === 'airballoon';
        if (moveData.type === 'Ground' && isTargetLevitating) {
          return 0; // Ground move fails against airborne target
        }

        // Electric vs Lightning Rod (e.g. Raichu absorbs Electric)
        if (moveData.type === 'Electric') {
          const hasLightningRod = otherSide.active.some((f: any) => f && !f.fainted && f.ability === 'lightningrod');
          if (hasLightningRod && targetMon.ability !== 'lightningrod') {
            score -= 80; // Electric move absorbed by Lightning Rod ally
          }
        }

        const immune = !Dex.getImmunity(moveData.type, targetTypes);
        if (immune) {
          score -= 70; // Highly penalize immune moves
        } else {
          const eff = Dex.getEffectiveness(moveData.type, targetTypes);
          if (eff > 0) {
            score += 35 * eff; // Super-effective bonus
          } else if (eff < 0) {
            score += 15 * eff; // Resisted penalty
          }

          // Exact damage calculation using @smogon/calc
          try {
            const calcRes = calculateDamage(activeMon, targetMon, moveData.name, battle);
            if (calcRes.isGuaranteedOHKO) {
              score += 25;
            } else if (calcRes.ohkoChance > 0) {
              score += Math.floor(15 * calcRes.ohkoChance);
            } else if (calcRes.isGuaranteed2HKO || calcRes.minPercent >= 45) {
              score += 10;
            }
          } catch {
            // Keep existing score
          }
        }
      }
    }

    // Check Kill Potential vs Trap Kill
    const killCheck = canScoreSafeKill(battle, sideId, slotIndex, moveId, action.target);

    if (killCheck.canKill) {
      if (killCheck.isTrap) {
        // TRAP KILL: We would KO the foe IF we moved, but a priority move (like Sucker Punch)
        // or a faster opponent will KO us FIRST before we can move!
        // Heavily penalize walking into this lethal trap!
        score -= 60;
      } else {
        // SAFE IMPACTFUL KILL: We can knock out the opponent safely!
        score += 70;
      }
    } else {
      // Cannot score a kill:
      // If the active Pokémon has negative offensive drops, staying in to attack is discouraged!
      if (statDropInfo.hasDrops && statDropInfo.offensiveDrop > 0) {
        score -= Math.min(45, Math.floor(statDropInfo.offensiveDrop * 25));
      }

      // Check if threatened by faster/priority KO
      const threat = isThreatenedByFasterOrPriorityKO(battle, sideId, slotIndex, moveData.priority || 0);
      if (threat.threatened) {
        score -= 50; // Attacking into lethal speed/priority will get us KO'd for free
      }
    }
  }

  return score;
}

/**
 * Scores a joint action using the heuristic pre-filter.
 */
export function scoreJointAction(battle: Battle, sideId: 'p1' | 'p2', jointAction: JointAction): number {
  let totalScore = 0;
  jointAction.slotActions.forEach((action, idx) => {
    totalScore += scoreSingleAction(battle, sideId, idx, action);
  });

  // Penalize Double-Protect so passive double-stalling doesn't crowd out real offensive/tempo lines
  const protectMoves = new Set(['protect', 'detect', 'spikyshield', 'banefulbunker', 'silktrap']);
  if (
    jointAction.slotActions.length === 2 &&
    jointAction.slotActions[0]?.type === 'move' &&
    jointAction.slotActions[1]?.type === 'move' &&
    protectMoves.has(jointAction.slotActions[0]?.moveId || '') &&
    protectMoves.has(jointAction.slotActions[1]?.moveId || '')
  ) {
    totalScore -= 65;
  }

  // Stage 4: Entity-NNUE Policy Prior boost (or Stage 3 MLP fallback)
  const nnuePolicy = getNNUEPolicyModel();
  if (nnuePolicy) {
    try {
      const entAct = extractEntityActionFeatures(battle, sideId, jointAction, totalScore);
      const logit = Math.max(-2.5, Math.min(2.5, nnuePolicy.scoreAction(entAct)));
      // Smooth non-negative boost (+0 to +55) promoting entity-aware high-probability RL/human moves
      if (logit > 0) {
        totalScore += Math.round(logit * 22);
      }
    } catch {}
  } else {
    const policyModel = getPolicyModel();
    if (policyModel) {
      try {
        const actFeats = extractActionFeatures(battle, sideId, jointAction, totalScore);
        const policyScore = Math.max(-1.0, Math.min(1.5, policyModel.predict(actFeats)));
        const policyDelta = policyScore > 0 ? Math.round(policyScore * 30) : 0;
        totalScore += policyDelta;
      } catch {}
    }
  }

  jointAction.score = totalScore;
  return totalScore;
}

const SETUP_AND_SPEED_MOVES = new Set([
  'nastyplot', 'calmmind', 'swordsdance', 'dragondance', 'bulkup', 'irondefense',
  'tailwind', 'trickroom', 'icywind', 'electroweb', 'thunderwave', 'willowisp', 'spore'
]);

function isAttackingSlotAction(sa: SingleAction): boolean {
  if (sa.type !== 'move' || !sa.moveId) return false;
  const move = Dex.moves.get(sa.moveId);
  return !!move && move.category !== 'Status' && move.basePower > 0;
}

/**
 * Prunes the legal joint actions down to top K (default K=8) candidates,
 * ensuring offensive pressure, setup/speed control, stat drop resets, priority threats, and defensive options are all represented.
 */
export function pruneJointActions(battle: Battle, sideId: 'p1' | 'p2', actions: JointAction[], maxK = 8): JointAction[] {
  if (actions.length <= maxK) {
    actions.forEach(a => scoreJointAction(battle, sideId, a));
    return actions;
  }

  // Score all actions
  actions.forEach(a => scoreJointAction(battle, sideId, a));

  // Sort descending by score
  const sorted = [...actions].sort((a, b) => (b.score || 0) - (a.score || 0));

  // Diversity bucket preservation
  const selected: JointAction[] = [];
  const selectedIds = new Set<string>();

  const addAction = (a: JointAction | undefined) => {
    if (a && !selectedIds.has(a.id) && selected.length < maxK) {
      selected.push(a);
      selectedIds.add(a.id);
    }
  };

  const side = battle[sideId];
  const slot0Mon = side.active[0];
  const slot1Mon = side.active[1];
  const slot0Drops = analyzePokemonStatDrops(slot0Mon);
  const slot1Drops = analyzePokemonStatDrops(slot1Mon);

  // 1. If slot 0 has stat drops, explicitly preserve top switch action for slot 0
  if (slot0Drops.hasDrops) {
    addAction(sorted.find(a => a.slotActions[0]?.type === 'switch'));
  }

  // 2. If slot 1 has stat drops, explicitly preserve top switch action for slot 1
  if (slot1Drops.hasDrops) {
    addAction(sorted.find(a => a.slotActions[1]?.type === 'switch'));
  }

  // 3. Wide Guard or Redirection if available and relevant
  addAction(sorted.find(a =>
    a.slotActions.some(sa => sa.moveId === 'wideguard' || sa.moveId === 'followme' || sa.moveId === 'ragepowder')
  ));

  // 4. Top tactical staple / Protect / Priority move / Mega action
  addAction(sorted.find(a =>
    a.slotActions.some(sa => sa.moveId && TACTICAL_MOVES.has(sa.moveId)) ||
    a.slotActions.some(sa => sa.isMega)
  ));

  // 5. Offensive Pressure Diversity: always guarantee real attacking lines enter the Nash matrix!
  // 5a. Top action where slot 0 attacks (paired with Protect/Switch/Attack)
  addAction(sorted.find(a => isAttackingSlotAction(a.slotActions[0])));
  // 5b. Top action where slot 1 attacks
  addAction(sorted.find(a => a.slotActions[1] && isAttackingSlotAction(a.slotActions[1])));
  // 5c. Top reliable non-conditional attack (e.g. Kowtow Cleave alongside Sucker Punch!)
  addAction(sorted.find(a =>
    a.slotActions.some(sa => isAttackingSlotAction(sa) && sa.moveId !== 'suckerpunch' && sa.moveId !== 'fakeout') &&
    a.slotActions.every(sa => sa.moveId !== 'suckerpunch')
  ));
  // 5d. Top double-attacking action (maximum offensive pressure)
  addAction(sorted.find(a =>
    a.slotActions.length === 2 &&
    isAttackingSlotAction(a.slotActions[0]) &&
    isAttackingSlotAction(a.slotActions[1])
  ));

  // 6. Setup / Speed Control Diversity (Nasty Plot, Calm Mind, Tailwind, Trick Room, etc.)
  addAction(sorted.find(a =>
    a.slotActions.some(sa => sa.moveId && SETUP_AND_SPEED_MOVES.has(sa.moveId))
  ));

  // 7. At least 1 general switch option if available
  addAction(sorted.find(a => a.slotActions.some(sa => sa.type === 'switch')));

  // 8. Fill remaining slots with highest-scoring actions while preventing a single conditional move (e.g. Sucker Punch) from monopolizing all 8 slots
  const maxSameSuckerPunch = Math.max(2, Math.floor(maxK / 2));
  let suckerPunchCount = selected.filter(a => a.slotActions.some(sa => sa.moveId === 'suckerpunch')).length;

  for (const a of sorted) {
    if (selected.length >= maxK) break;
    if (selectedIds.has(a.id)) continue;
    const usesSucker = a.slotActions.some(sa => sa.moveId === 'suckerpunch');
    if (usesSucker && suckerPunchCount >= maxSameSuckerPunch) continue;
    addAction(a);
    if (usesSucker) suckerPunchCount++;
  }

  // Fallback fill if diversity cap left empty slots
  for (const a of sorted) {
    if (selected.length >= maxK) break;
    addAction(a);
  }

  // Re-sort selected by score descending so highest-value lines appear first
  selected.sort((a, b) => (b.score || 0) - (a.score || 0));
  return selected;
}

/**
 * Selects a random legal action string for quick simulation.
 */
export function getRandomLegalAction(battle: Battle, sideId: 'p1' | 'p2'): string {
  const actions = generateLegalJointActions(battle, sideId);
  if (actions.length === 0) return 'pass, pass';
  const randomIndex = Math.floor(Math.random() * actions.length);
  return actions[randomIndex].id;
}
