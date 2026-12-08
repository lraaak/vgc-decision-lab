import { calculate, Generations, Pokemon as CalcPokemon, Move as CalcMove, Field as CalcField } from '@smogon/calc';
import { Battle, Dex, Pokemon, Side } from 'pokemon-showdown';

const gen9 = Generations.get(9);

export interface CalcResult {
  damage: number[];
  minDamage: number;
  maxDamage: number;
  minPercent: number;
  maxPercent: number;
  fullDesc: string;
  koChanceText?: string;
  ohkoChance: number; // 0.0 to 1.0
  isGuaranteedOHKO: boolean;
  isGuaranteed2HKO: boolean;
}

/**
 * Normalizes a Pokémon species name for Smogon Calc.
 * Strips Champions-specific suffix variants like '-Mega-Z' down to standard Mega or Base forms.
 */
export function normalizeSpeciesName(name: string): string {
  // Strip custom Champions Z variants (e.g. Absol-Mega-Z -> Absol-Mega)
  let clean = name.replace(/-Z$/i, '');
  return clean;
}

/**
 * Maps Showdown's field conditions (weather, terrain, side conditions) into Smogon Calc's Field.
 */
export function extractCalcField(battle: Battle, attackerSide: Side, defenderSide: Side): CalcField {
  // Weather mapping
  let weather: 'Sun' | 'Rain' | 'Sand' | 'Snow' | undefined;
  const w = battle.field.weather;
  if (w === 'sunnyday' || w === 'desolateland') weather = 'Sun';
  else if (w === 'raindance' || w === 'primordialsea') weather = 'Rain';
  else if (w === 'sandstorm') weather = 'Sand';
  else if (w === 'snow' || w === 'hail') weather = 'Snow';

  // Terrain mapping
  let terrain: 'Electric' | 'Grassy' | 'Misty' | 'Psychic' | undefined;
  const t = battle.field.terrain;
  if (t === 'electricterrain') terrain = 'Electric';
  else if (t === 'grassyterrain') terrain = 'Grassy';
  else if (t === 'mistyterrain') terrain = 'Misty';
  else if (t === 'psychicterrain') terrain = 'Psychic';

  return new CalcField({
    gameType: 'Doubles',
    weather,
    terrain,
    attackerSide: {
      isTailwind: !!attackerSide.sideConditions['tailwind'],
      isReflect: !!attackerSide.sideConditions['reflect'],
      isLightScreen: !!attackerSide.sideConditions['lightscreen'],
      isAuroraVeil: !!attackerSide.sideConditions['auroraveil']
    },
    defenderSide: {
      isTailwind: !!defenderSide.sideConditions['tailwind'],
      isReflect: !!defenderSide.sideConditions['reflect'],
      isLightScreen: !!defenderSide.sideConditions['lightscreen'],
      isAuroraVeil: !!defenderSide.sideConditions['auroraveil']
    }
  });
}

/**
 * Instantiates a Smogon Calc Pokemon from a Showdown Pokemon instance,
 * resolving lowercase Showdown IDs (e.g. 'chopleberry', 'goodasgold') into proper
 * @smogon/calc display names ('Chople Berry', 'Good as Gold') and forwarding exact EVs/IVs.
 */
export function toCalcPokemon(mon: Pokemon): CalcPokemon {
  const speciesName = normalizeSpeciesName(mon.species.name);

  // Resolve Showdown lowercase IDs -> proper display names required by @smogon/calc
  let itemName: string | undefined;
  if (mon.item) {
    const itemData = Dex.items.get(mon.item);
    itemName = itemData?.exists ? itemData.name : mon.item;
  }

  let abilityName: string | undefined;
  if (mon.ability) {
    const abData = Dex.abilities.get(mon.ability);
    abilityName = abData?.exists ? abData.name : mon.ability;
  }

  const rawEvs = mon.set?.evs;
  let evs: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number } | undefined;
  if (rawEvs) {
    const vals = [rawEvs.hp || 0, rawEvs.atk || 0, rawEvs.def || 0, rawEvs.spa || 0, rawEvs.spd || 0, rawEvs.spe || 0];
    const sum = vals.reduce((a, b) => a + b, 0);
    const max = Math.max(...vals);
    // Auto-convert Gen 9 Champions 66-SP spreads (0..32 per stat, total <= 66) -> Lv50 equivalent standard EVs (0..252)
    const isChampionsSP = sum > 0 && sum <= 66 && max <= 32;
    const toEv = (v: number) => (isChampionsSP ? (v <= 0 ? 0 : Math.min(252, (v - 1) * 8 + 4)) : v);
    evs = {
      hp: toEv(vals[0]),
      atk: toEv(vals[1]),
      def: toEv(vals[2]),
      spa: toEv(vals[3]),
      spd: toEv(vals[4]),
      spe: toEv(vals[5])
    };
  }

  const rawIvs = mon.set?.ivs;
  const ivs = rawIvs
    ? {
        hp: rawIvs.hp ?? 31,
        atk: rawIvs.atk ?? 31,
        def: rawIvs.def ?? 31,
        spa: rawIvs.spa ?? 31,
        spd: rawIvs.spd ?? 31,
        spe: rawIvs.spe ?? 31
      }
    : undefined;

  const options: any = {
    level: mon.level || 50,
    item: itemName,
    ability: abilityName,
    nature: mon.set?.nature || 'Hardy',
    evs,
    ivs,
    curHP: mon.hp,
    boosts: { ...mon.boosts },
    status: (mon.status || undefined) as any
  };

  try {
    return new CalcPokemon(gen9, speciesName, options);
  } catch {
    // If specific form fails (e.g. custom Mega), try base species
    try {
      const baseSpecies = normalizeSpeciesName(mon.baseSpecies?.name || speciesName.split('-')[0]);
      return new CalcPokemon(gen9, baseSpecies, options);
    } catch {
      // Return bare default
      return new CalcPokemon(gen9, 'Pikachu', options);
    }
  }
}

/**
 * Calculates damage for an attacking move against a target.
 * Gracefully falls back to observed Showdown HP delta if calculation fails.
 */
export function calculateDamage(
  attacker: Pokemon,
  defender: Pokemon,
  moveName: string,
  battle?: Battle,
  observedHpDelta?: number
): CalcResult {
  if (!attacker || !defender) {
    return {
      damage: [0],
      minDamage: 0,
      maxDamage: 0,
      minPercent: 0,
      maxPercent: 0,
      fullDesc: `${moveName}`,
      ohkoChance: 0,
      isGuaranteedOHKO: false,
      isGuaranteed2HKO: false
    };
  }

  // Check if move is non-damaging status move
  const moveData = Dex.moves.get(moveName);
  if (!moveData || moveData.category === 'Status') {
    return {
      damage: [0],
      minDamage: 0,
      maxDamage: 0,
      minPercent: 0,
      maxPercent: 0,
      fullDesc: `${attacker.name} uses ${moveName}`,
      ohkoChance: 0,
      isGuaranteedOHKO: false,
      isGuaranteed2HKO: false
    };
  }

  const defenderHp = defender.hp || defender.maxhp || 100;

  try {
    const calcAttacker = toCalcPokemon(attacker);
    const calcDefender = toCalcPokemon(defender);
    const calcMove = new CalcMove(gen9, moveName);

    let calcField: CalcField;
    if (battle && attacker.side && defender.side) {
      calcField = extractCalcField(battle, attacker.side, defender.side);
    } else {
      calcField = new CalcField({ gameType: 'Doubles' });
    }

    const result = calculate(gen9, calcAttacker, calcDefender, calcMove, calcField);
    const damageArray = Array.isArray(result.damage)
      ? (typeof result.damage[0] === 'number' ? (result.damage as number[]) : [0])
      : [result.damage as number];

    const minDamage = result.range()[0];
    const maxDamage = result.range()[1];
    const minPercent = Number(((minDamage / defenderHp) * 100).toFixed(1));
    const maxPercent = Number(((maxDamage / defenderHp) * 100).toFixed(1));

    const koChance = result.kochance();
    const ohkoChance = (koChance && koChance.n === 1 ? koChance.chance : undefined) ?? (minDamage >= defenderHp ? 1.0 : 0);

    return {
      damage: damageArray,
      minDamage,
      maxDamage,
      minPercent,
      maxPercent,
      fullDesc: result.fullDesc(),
      koChanceText: koChance?.text,
      ohkoChance,
      isGuaranteedOHKO: minDamage >= defenderHp,
      isGuaranteed2HKO: minDamage * 2 >= defenderHp
    };
  } catch (err) {
    // Graceful fallback: Use observed Showdown simulator HP delta
    const delta = observedHpDelta !== undefined ? observedHpDelta : 0;
    const pct = Number(((delta / defenderHp) * 100).toFixed(1));
    const isOHKO = delta >= defenderHp;

    return {
      damage: [delta],
      minDamage: delta,
      maxDamage: delta,
      minPercent: pct,
      maxPercent: pct,
      fullDesc: `${attacker.name} ${moveName} vs. ${defender.name}: ~${delta} HP (${pct}%)`,
      koChanceText: isOHKO ? '100% chance to OHKO' : undefined,
      ohkoChance: isOHKO ? 1.0 : 0,
      isGuaranteedOHKO: isOHKO,
      isGuaranteed2HKO: delta * 2 >= defenderHp
    };
  }
}
