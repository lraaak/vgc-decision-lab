import { Dex, Teams } from 'pokemon-showdown';
import { EntityPolicyNet, softmax } from './policy-net.js';
import { EntityActionInput, SparseToken } from './entity-features.js';
import { getMetaPriors, getNNUEPreviewModel } from './model-loader.js';

export const PREVIEW_SPARSE_DIM = 2048;
export const PREVIEW_DENSE_DIM = 12;

export interface BringPlanCandidate {
  order: string; // e.g. "1234" (1-indexed slots into 6-mon team)
  leadIndices: [number, number]; // 0-indexed
  backIndices: [number, number]; // 0-indexed
  leadNames: [string, string];
  backNames: [string, string];
  leftOutNames: string[];
  heuristicScore: number;
  reasons: string[];
  features: EntityActionInput;
}

export interface TeamPreviewRecommendation {
  order: string;
  leadIndices: [number, number];
  backIndices: [number, number];
  leadNames: [string, string];
  backNames: [string, string];
  leftOutNames: string[];
  confidence: number; // 0..1
  reasons: string[];
}

export interface FullTeamPreviewAdvice {
  usedNeuralModel: boolean;
  p1Recommendations: TeamPreviewRecommendation[];
  p2PredictedLeads: TeamPreviewRecommendation[];
}

interface PreviewMon {
  idx0: number; // 0-indexed
  species: string;
  cleanId: string;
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

function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function cleanId(s?: string): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function parseTeamForPreview(packedOrSpecies: string | string[]): PreviewMon[] {
  const dex = Dex.forFormat('gen9championsvgc2026regmc');
  const sets = Array.isArray(packedOrSpecies)
    ? packedOrSpecies.map(sp => ({ species: sp, name: sp, ability: '', item: '', moves: [] as string[] }))
    : (Teams.unpack(packedOrSpecies) || []);

  return sets.slice(0, 6).map((s: any, idx0: number) => {
    const sp = dex.species.get(s.species || s.name);
    const types = sp?.types ? [...sp.types] : ['Normal'];
    const ability = cleanId(s.ability);
    const item = cleanId(s.item);
    const moves = (s.moves || []).map((m: string) => cleanId(m));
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
      idx0,
      species: sp?.exists ? sp.name : (s.species || s.name || `Mon${idx0 + 1}`),
      cleanId: cleanId(sp?.exists ? sp.name : (s.species || s.name)),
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

function monMatchupVsOpp(mon: PreviewMon, oppTeam: PreviewMon[]): { off: number; def: number } {
  if (oppTeam.length === 0) return { off: 0, def: 0 };
  const dex = Dex.forFormat('gen9championsvgc2026regmc');
  let offTotal = 0;
  let defTotal = 0;

  const attackTypes = new Set<string>(mon.types);
  for (const mId of mon.moves) {
    const mv = dex.moves.get(mId);
    if (mv && mv.exists && mv.basePower >= 50) attackTypes.add(mv.type);
  }

  for (const foe of oppTeam) {
    let bestOff = 0;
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
    offTotal += bestOff;

    let defScore = 0;
    for (const ft of foe.types) {
      if (!dex.getImmunity(ft, mon.types)) defScore += 0.35;
      else {
        const eff = dex.getEffectiveness(ft, mon.types);
        if (eff < 0) defScore += 0.2;
        else if (eff === 1) defScore -= 0.22;
        else if (eff >= 2) defScore -= 0.42;
      }
    }
    if (mon.hasIntimidate) {
      if (foe.ability === 'defiant' || foe.ability === 'competitive') defScore -= 0.45;
      else if (foe.baseOff >= 100) defScore += 0.12;
    }
    defTotal += defScore;
  }

  return { off: offTotal / oppTeam.length, def: defTotal / oppTeam.length };
}

/**
 * Enumerates all valid (2 Leads + 2 Back) bring plans for a 6-mon team against opp6,
 * attaching exact sparse entity + 12-dim dense matchup features for EntityPreviewNet.
 */
export function enumerateBringPlans(
  myPackedOrSpecies: string | string[],
  oppPackedOrSpecies: string | string[]
): BringPlanCandidate[] {
  const myTeam = parseTeamForPreview(myPackedOrSpecies);
  const oppTeam = parseTeamForPreview(oppPackedOrSpecies);
  if (myTeam.length < 4) return [];

  const priors = getMetaPriors();
  const matchups = myTeam.map(m => monMatchupVsOpp(m, oppTeam));
  const plans: BringPlanCandidate[] = [];

  const n = myTeam.length;
  // All C(n, 4) brings x C(4, 2) lead pairs (<= 90 candidates for n=6)
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      for (let c = b + 1; c < n; c++) {
        for (let d = c + 1; d < n; d++) {
          const quadIdx = [a, b, c, d];
          const leftOut = myTeam.filter((_, idx) => !quadIdx.includes(idx));

          for (let li = 0; li < 4; li++) {
            for (let lj = li + 1; lj < 4; lj++) {
              const l1Idx = quadIdx[li];
              const l2Idx = quadIdx[lj];
              const backIdx = quadIdx.filter((_, k) => k !== li && k !== lj);
              const b1Idx = backIdx[0];
              const b2Idx = backIdx[1];

              const l1 = myTeam[l1Idx];
              const l2 = myTeam[l2Idx];
              const b1 = myTeam[b1Idx];
              const b2 = myTeam[b2Idx];
              const brought = [l1, l2, b1, b2];

              const avgOff = brought.reduce((s, m) => s + matchups[m.idx0].off, 0) / 4;
              const avgDef = brought.reduce((s, m) => s + matchups[m.idx0].def, 0) / 4;
              const leadOff = (matchups[l1Idx].off + matchups[l2Idx].off) / 2;
              const leadDef = (matchups[l1Idx].def + matchups[l2Idx].def) / 2;

              const hasMega = brought.some(m => m.isMega) ? 1 : 0;
              const hasSpeedCtrl = brought.some(m => m.hasTailwind || m.hasTrickRoom) ? 1 : 0;
              const leadSupport = (l1.hasFakeOut || l2.hasFakeOut || l1.hasRedirection || l2.hasRedirection) ? 1 : 0;
              const leadIntim = (l1.hasIntimidate || l2.hasIntimidate) ? 1 : 0;

              let weatherSyn = 0;
              if (brought.some(m => m.weatherSet === 'rain') && brought.some(m => m.ability === 'swiftswim' || m.types.includes('Water'))) weatherSyn = 1;
              else if (brought.some(m => m.weatherSet === 'sun') && brought.some(m => m.ability === 'chlorophyll' || m.ability === 'solarpower' || m.types.includes('Fire'))) weatherSyn = 1;
              else if (brought.some(m => m.weatherSet === 'sand') && brought.some(m => m.ability === 'sandrush')) weatherSyn = 1;

              let terrainSyn = 0;
              if (brought.some(m => m.terrainSet !== null) && brought.some(m => m.ability === 'unburden' || m.moves.includes('expandingforce') || m.moves.includes('grassyglide'))) terrainSyn = 1;

              const pairKey = [l1.species, l2.species].sort().join('+');
              const pairPrior = Math.log1p(priors?.pairLeadCounts?.[pairKey] || 0) / 4;
              const leadPrior = (Math.log1p(priors?.speciesLeadCounts?.[l1.species] || 0) + Math.log1p(priors?.speciesLeadCounts?.[l2.species] || 0)) / 8;

              const heuristicScore =
                avgOff * 1.4 +
                avgDef * 1.1 +
                leadOff * 0.5 +
                leadDef * 0.4 +
                hasMega * 0.55 +
                hasSpeedCtrl * 0.30 +
                leadSupport * 0.25 +
                leadIntim * 0.12 +
                weatherSyn * 0.35 +
                terrainSyn * 0.35 +
                pairPrior * 0.50 +
                leadPrior * 0.25;

              // Build sparse entity tokens for 6v6 Team Preview Net
              const tokenMap = new Map<number, number>();
              const addTok = (key: string, val = 1.0) => {
                const idx = fnv1a(key) % PREVIEW_SPARSE_DIM;
                tokenMap.set(idx, (tokenMap.get(idx) || 0) + val);
              };

              addTok(`lead:${l1.cleanId}`, 1.0);
              addTok(`lead:${l2.cleanId}`, 1.0);
              addTok(`back:${b1.cleanId}`, 0.85);
              addTok(`back:${b2.cleanId}`, 0.85);
              const sortedLeadId = [l1.cleanId, l2.cleanId].sort().join('+');
              addTok(`lead_pair:${sortedLeadId}`, 1.2);

              for (const lo of leftOut) {
                addTok(`left_out:${lo.cleanId}`, 0.7);
              }
              for (const foe of oppTeam) {
                addTok(`lead_vs:${l1.cleanId}|${foe.cleanId}`, 0.45);
                addTok(`lead_vs:${l2.cleanId}|${foe.cleanId}`, 0.45);
                addTok(`bring_vs:${b1.cleanId}|${foe.cleanId}`, 0.30);
                addTok(`bring_vs:${b2.cleanId}|${foe.cleanId}`, 0.30);
                for (const lo of leftOut) {
                  addTok(`out_vs:${lo.cleanId}|${foe.cleanId}`, 0.25);
                }
              }

              const sparse: SparseToken[] = [];
              for (const [idx, val] of tokenMap.entries()) {
                sparse.push({ idx, val: Number(Math.max(-4, Math.min(4, val)).toFixed(4)) });
              }
              sparse.sort((x, y) => x.idx - y.idx);

              const dense = [
                avgOff,
                avgDef,
                leadOff,
                leadDef,
                hasMega,
                hasSpeedCtrl,
                leadSupport,
                leadIntim,
                weatherSyn,
                terrainSyn,
                pairPrior,
                leadPrior
              ];

              const reasons: string[] = [];
              if (hasMega) reasons.push('Mega Carry');
              if (weatherSyn) reasons.push('Weather Core');
              if (terrainSyn) reasons.push('Terrain Synergy');
              if (hasSpeedCtrl) reasons.push('Speed Control');
              if (leadSupport) reasons.push('Turn-1 Support');
              if (avgOff >= 0.45) reasons.push('Strong Offensive Coverage');
              if (avgDef >= 0.08) reasons.push('Solid Defensive Matchup');
              if (reasons.length === 0) reasons.push('Balanced 4-of-6 Core');

              plans.push({
                order: `${l1Idx + 1}${l2Idx + 1}${b1Idx + 1}${b2Idx + 1}`,
                leadIndices: [l1Idx, l2Idx],
                backIndices: [b1Idx, b2Idx],
                leadNames: [l1.species, l2.species],
                backNames: [b1.species, b2.species],
                leftOutNames: leftOut.map(m => m.species),
                heuristicScore,
                reasons: reasons.slice(0, 3),
                features: { sparse, dense }
              });
            }
          }
        }
      }
    }
  }

  return plans;
}

/**
 * Ranks all 4-of-6 bring plans using the trained Neural Team Preview Model (nnue_preview.json)
 * blended cleanly with matchup heuristics, and returns Top-K diverse bring recommendations.
 */
export function rankTeamPreviewPlans(
  myPacked: string,
  oppPacked: string,
  topK = 3,
  previewModelOverride?: EntityPolicyNet | null
): { usedNeuralModel: boolean; recommendations: TeamPreviewRecommendation[]; allScored: Array<{ plan: BringPlanCandidate; prob: number }> } {
  const plans = enumerateBringPlans(myPacked, oppPacked);
  if (plans.length === 0) {
    return { usedNeuralModel: false, recommendations: [], allScored: [] };
  }

  const previewNet = previewModelOverride !== undefined ? previewModelOverride : getNNUEPreviewModel();
  let logits: number[];
  let usedNeuralModel = false;

  if (previewNet && previewNet.core.denseDim === PREVIEW_DENSE_DIM) {
    usedNeuralModel = true;
    logits = plans.map(p => 0.72 * previewNet.scoreAction(p.features) + 0.28 * p.heuristicScore);
  } else {
    logits = plans.map(p => p.heuristicScore * 2.0);
  }

  const probs = softmax(logits, 0.55);
  const scored = plans
    .map((plan, idx) => ({ plan, prob: probs[idx] }))
    .sort((a, b) => b.prob - a.prob);

  // Compute exact marginal probability per lead pair (summing across all 6 back-2 variants of that lead pair)
  const leadPairMass = new Map<string, number>();
  for (const item of scored) {
    const lpKey = [...item.plan.leadNames].sort().join('+');
    leadPairMass.set(lpKey, (leadPairMass.get(lpKey) || 0) + item.prob);
  }

  // Pick Top-K recommendations with distinct lead pairs so the UI shows genuinely different gameplans
  const picked: TeamPreviewRecommendation[] = [];
  const seenLeadPairs = new Set<string>();
  for (const item of scored) {
    if (picked.length >= topK) break;
    const lpKey = [...item.plan.leadNames].sort().join('+');
    if (seenLeadPairs.has(lpKey)) continue;
    seenLeadPairs.add(lpKey);
    picked.push({
      order: item.plan.order,
      leadIndices: item.plan.leadIndices,
      backIndices: item.plan.backIndices,
      leadNames: item.plan.leadNames,
      backNames: item.plan.backNames,
      leftOutNames: item.plan.leftOutNames,
      confidence: Number((leadPairMass.get(lpKey) || item.prob).toFixed(4)),
      reasons: item.plan.reasons
    });
  }

  return { usedNeuralModel, recommendations: picked, allScored: scored };
}

/**
 * Selects a 4-of-6 bring order for self-play (temperature > 0) or Arena/Live (temperature = 0).
 */
export function selectNeuralTeamPreview(
  myPacked: string,
  oppPacked: string,
  temperature = 0
): string {
  const { allScored } = rankTeamPreviewPlans(myPacked, oppPacked, 3);
  if (allScored.length === 0) return '1234';
  if (temperature <= 0) return allScored[0].plan.order;

  // Top-10 temperature-scaled sampling for self-play exploration
  const topSlice = allScored.slice(0, Math.min(10, allScored.length));
  const weights = topSlice.map(x => Math.pow(Math.max(1e-6, x.prob), 1 / Math.max(0.15, temperature)));
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  let r = Math.random() * sum;
  for (let i = 0; i < topSlice.length; i++) {
    r -= weights[i];
    if (r <= 0) return topSlice[i].plan.order;
  }
  return topSlice[0].plan.order;
}

/**
 * Full 6v6 Team Preview Advisor: returns Your Top 3 Best 4-of-6 Brings AND Opponent's Top 3 Predicted Leads.
 */
export function recommendTeamPreview(
  p1Packed: string,
  p2Packed: string,
  topK = 3
): FullTeamPreviewAdvice {
  const p1 = rankTeamPreviewPlans(p1Packed, p2Packed, topK);
  const p2 = rankTeamPreviewPlans(p2Packed, p1Packed, topK);
  return {
    usedNeuralModel: p1.usedNeuralModel,
    p1Recommendations: p1.recommendations,
    p2PredictedLeads: p2.recommendations
  };
}
