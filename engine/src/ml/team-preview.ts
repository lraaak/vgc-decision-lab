import { Dex, Teams } from 'pokemon-showdown';
import { getMetaPriors, scoreBackPairWithPriors, getNNUEPreviewModel } from './model-loader.js';
import { selectNeuralTeamPreview } from './preview-net.js';

interface ParsedMonLite {
  index: number; // 1-indexed slot in 6-mon team
  species: string;
  types: string[];
  ability: string;
  item: string;
  moves: string[];
  baseSpe: number;
  baseOff: number;
  isMega: boolean;
  hasFakeOut: boolean;
  hasIntimidate: boolean;
  hasTailwind: boolean;
  hasTrickRoom: boolean;
  hasRedirection: boolean;
  weatherSet: string | null;
  terrainSet: string | null;
}

function parsePackedTeamLite(packed: string): ParsedMonLite[] {
  const dex = Dex.forFormat('gen9championsvgc2026regmc');
  const sets = Teams.unpack(packed) || [];
  return sets.slice(0, 6).map((s: any, idx: number) => {
    const sp = dex.species.get(s.species || s.name);
    const types = sp?.types ? [...sp.types] : ['Normal'];
    const ability = (s.ability || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const item = (s.item || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const moves = (s.moves || []).map((m: string) => m.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const bs = sp?.baseStats || { hp: 80, atk: 80, def: 80, spa: 80, spd: 80, spe: 80 };

    const itemData = item ? dex.items.get(item) : null;
    const isMega = !!(itemData?.megaStone || item.endsWith('ite') || (s.species || '').includes('-Mega'));

    let weatherSet: string | null = null;
    if (ability === 'drizzle') weatherSet = 'rain';
    else if (ability === 'drought') weatherSet = 'sun';
    else if (ability === 'sandstream') weatherSet = 'sand';
    else if (ability === 'snowwarning') weatherSet = 'snow';

    let terrainSet: string | null = null;
    if (ability === 'grassysurge') terrainSet = 'grassy';
    else if (ability === 'psychicsurge') terrainSet = 'psychic';
    else if (ability === 'electricsurge') terrainSet = 'electric';

    return {
      index: idx + 1,
      species: sp?.name || s.species || s.name || `Mon${idx + 1}`,
      types,
      ability,
      item,
      moves,
      baseSpe: bs.spe || 80,
      baseOff: Math.max(bs.atk || 80, bs.spa || 80),
      isMega,
      hasFakeOut: moves.includes('fakeout'),
      hasIntimidate: ability === 'intimidate',
      hasTailwind: moves.includes('tailwind'),
      hasTrickRoom: moves.includes('trickroom'),
      hasRedirection: moves.includes('followme') || moves.includes('ragepowder'),
      weatherSet,
      terrainSet
    };
  });
}

/**
 * Computes how well `mon` matches up offensively and defensively into `oppTeam` (all 6 mons).
 */
function scoreMonVsTeam(mon: ParsedMonLite, oppTeam: ParsedMonLite[]): number {
  if (oppTeam.length === 0) return 0;
  const dex = Dex.forFormat('gen9championsvgc2026regmc');
  let total = 0;

  for (const foe of oppTeam) {
    // Offensive pressure from mon's actual moves (or STAB fallback)
    let bestOff = 0;
    const attackTypes = new Set<string>(mon.types);
    for (const mId of mon.moves) {
      const mv = dex.moves.get(mId);
      if (mv && mv.exists && mv.basePower >= 50) attackTypes.add(mv.type);
    }

    for (const t of attackTypes) {
      if (!dex.getImmunity(t, foe.types)) continue;
      if (t === 'Ground' && (foe.types.includes('Flying') || foe.ability === 'levitate')) continue;
      const eff = dex.getEffectiveness(t, foe.types);
      const isStab = mon.types.includes(t);
      let s = 0;
      if (eff >= 2) s = isStab ? 1.0 : 0.75;
      else if (eff === 1) s = isStab ? 0.65 : 0.45;
      else if (eff === 0) s = isStab ? 0.15 : 0.05;
      if (s > bestOff) bestOff = s;
    }

    // Defensive resilience against foe's STAB types
    let defScore = 0;
    for (const ft of foe.types) {
      if (!dex.getImmunity(ft, mon.types)) {
        defScore += 0.35;
      } else {
        const eff = dex.getEffectiveness(ft, mon.types);
        if (eff < 0) defScore += 0.2;
        else if (eff === 1) defScore -= 0.22;
        else if (eff >= 2) defScore -= 0.42;
      }
    }

    // Intimidate bonus into physical foes (but penalize into Defiant/Competitive!)
    if (mon.hasIntimidate) {
      if (foe.ability === 'defiant' || foe.ability === 'competitive') defScore -= 0.45;
      else if (foe.baseOff >= 100) defScore += 0.12;
    }

    total += bestOff + defScore;
  }

  return total / oppTeam.length;
}

/**
 * Matchup-aware Team Preview Solver: selects the strongest 4-of-6 bring order (lead1, lead2, back1, back2)
 * given both teams' packed Pokepastes and scraped Meta Priors.
 * Optional `temperature > 0` adds slight softmax noise during self-play for exploration.
 */
export function selectSmartTeamPreview(
  myPacked: string,
  oppPacked: string,
  temperature = 0
): string {
  // Stage 4: Automatically use trained 6v6 Neural Team Preview Model (nnue_preview.json) when present!
  if (getNNUEPreviewModel()) {
    return selectNeuralTeamPreview(myPacked, oppPacked, temperature);
  }
  const myTeam = parsePackedTeamLite(myPacked);
  const oppTeam = parsePackedTeamLite(oppPacked);
  if (myTeam.length <= 4) {
    return myTeam.map(m => m.index).join('') || '1234';
  }

  const priors = getMetaPriors();

  // 1. Score each individual mon on matchup + role value + real Reg M-C usage prior
  const monScores = myTeam.map(mon => {
    let score = scoreMonVsTeam(mon, oppTeam);
    if (mon.isMega) score += 0.42; // Almost always bring your Mega carry!
    if (mon.hasTailwind || mon.hasTrickRoom) score += 0.22;
    if (mon.hasFakeOut || mon.hasRedirection) score += 0.18;
    if (mon.weatherSet || mon.terrainSet) score += 0.15;

    const leadCount = priors?.speciesLeadCounts?.[mon.species] || 0;
    score += Math.log1p(leadCount) * 0.04;

    if (temperature > 0) {
      score += (Math.random() - 0.5) * temperature;
    }
    return { mon, score };
  });

  // 2. Evaluate all C(n, 4) brings with pair/core synergy (Weather+Sweeper, Terrain+Unburden, TR+Slow)
  let bestBring: ParsedMonLite[] = monScores.slice(0, 4).map(x => x.mon);
  let bestBringScore = -Infinity;

  const n = monScores.length;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      for (let c = b + 1; c < n; c++) {
        for (let d = c + 1; d < n; d++) {
          const quad = [monScores[a], monScores[b], monScores[c], monScores[d]];
          let qScore = quad.reduce((s, x) => s + x.score, 0);

          const mons = quad.map(x => x.mon);
          // Require at least 1 Mega if team has one
          const hasMegaInBring = mons.some(m => m.isMega);
          if (hasMegaInBring) qScore += 0.25;

          // Weather synergy bonus
          const hasRain = mons.some(m => m.weatherSet === 'rain');
          const hasSun = mons.some(m => m.weatherSet === 'sun');
          const hasSand = mons.some(m => m.weatherSet === 'sand');
          if (hasRain && mons.some(m => m.ability === 'swiftswim' || m.types.includes('Water'))) qScore += 0.35;
          if (hasSun && mons.some(m => m.ability === 'chlorophyll' || m.ability === 'solarpower' || m.types.includes('Fire'))) qScore += 0.35;
          if (hasSand && mons.some(m => m.ability === 'sandrush')) qScore += 0.35;

          // Terrain synergy bonus
          const hasTerrain = mons.some(m => m.terrainSet !== null);
          if (hasTerrain && mons.some(m => m.ability === 'unburden' || m.moves.includes('expandingforce') || m.moves.includes('grassyglide'))) {
            qScore += 0.35;
          }

          // Trick Room synergy bonus
          const hasTR = mons.some(m => m.hasTrickRoom);
          if (hasTR && mons.filter(m => m.baseSpe <= 60).length >= 2) qScore += 0.30;

          if (qScore > bestBringScore) {
            bestBringScore = qScore;
            bestBring = mons;
          }
        }
      }
    }
  }

  // 3. Pick the best Lead Pair among the chosen 4 Pokémon (favoring Speed Control, Fake Out, Weather/Terrain, Intimidate, & scraped pairLeadCounts)
  let bestLeads: [ParsedMonLite, ParsedMonLite] = [bestBring[0], bestBring[1]];
  let bestLeadScore = -Infinity;

  for (let i = 0; i < bestBring.length; i++) {
    for (let j = i + 1; j < bestBring.length; j++) {
      const m1 = bestBring[i];
      const m2 = bestBring[j];
      let ls = 0;

      // Support / tempo lead synergy
      if (m1.hasFakeOut || m2.hasFakeOut) ls += 0.30;
      if (m1.hasTailwind || m2.hasTailwind) ls += 0.28;
      if (m1.hasTrickRoom || m2.hasTrickRoom) ls += 0.25;
      if (m1.hasRedirection || m2.hasRedirection) ls += 0.22;
      if (m1.weatherSet || m2.weatherSet) ls += 0.20;
      if (m1.terrainSet || m2.terrainSet) ls += 0.20;
      if (m1.hasIntimidate || m2.hasIntimidate) ls += 0.15;

      // Avoid double passive support lead (want at least 1 strong offensive presence)
      if (Math.max(m1.baseOff, m2.baseOff) >= 110) ls += 0.22;
      if (m1.hasFakeOut && m2.hasFakeOut) ls -= 0.15;

      // Scraped real ladder lead-pair frequency
      const pairKey = [m1.species, m2.species].sort().join('+');
      const pairCount = priors?.pairLeadCounts?.[pairKey] || 0;
      ls += Math.log1p(pairCount) * 0.20;

      if (temperature > 0) ls += (Math.random() - 0.5) * temperature;

      if (ls > bestLeadScore) {
        bestLeadScore = ls;
        bestLeads = [m1, m2];
      }
    }
  }

  const backs = bestBring.filter(m => m.index !== bestLeads[0].index && m.index !== bestLeads[1].index);
  return `${bestLeads[0].index}${bestLeads[1].index}${backs[0].index}${backs[1].index}`;
}

/**
 * Matchup-aware Hidden Opponent Back-2 scorer for Live Advisor (Deep / Ultra modes).
 * Combines real scraped Showdown ladder priors (`meta_priors.json`) with how well each
 * opponent bench candidate matches up against YOUR 6 Pokémon!
 */
export function scoreOpponentBackPairMatchup(
  p1Packed: string,
  p2Packed: string,
  lead1Idx: number,
  lead2Idx: number,
  back1Idx: number,
  back2Idx: number
): number {
  const p1Team = parsePackedTeamLite(p1Packed);
  const p2Team = parsePackedTeamLite(p2Packed);
  const l1 = p2Team[lead1Idx - 1];
  const l2 = p2Team[lead2Idx - 1];
  const b1 = p2Team[back1Idx - 1];
  const b2 = p2Team[back2Idx - 1];
  if (!l1 || !l2 || !b1 || !b2) return 1.0;

  // 1. Scraped Reg M-C ladder conditional prior
  const priorScore = scoreBackPairWithPriors(l1.species, l2.species, b1.species, b2.species);

  // 2. Matchup value of opponent's back-2 into YOUR team
  const m1 = scoreMonVsTeam(b1, p1Team) + (b1.isMega ? 0.45 : 0);
  const m2 = scoreMonVsTeam(b2, p1Team) + (b2.isMega ? 0.45 : 0);

  return priorScore + (m1 + m2) * 0.85;
}
