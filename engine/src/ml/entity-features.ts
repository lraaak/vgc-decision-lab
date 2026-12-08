import { Battle, Dex } from 'pokemon-showdown';
import { JointAction } from '../actions.js';
import {
  BOARD_FEATURE_DIM,
  ACTION_FEATURE_DIM,
  extractBoardFeatures,
  extractActionFeatures,
  mirrorBoardFeatures
} from './features.js';

/**
 * Partitioned sparse bucket layout guarantees O(k) exact P1 <-> P2 symmetry:
 * - [0 .. 959]:      Player 1 entity/pair tokens
 * - [960 .. 1919]:   Exact Player 2 mirror of [0 .. 959]
 * - [1920 .. 2047]:  Symmetric global field tokens (weather, terrain, trick room, turn bucket)
 */
export const SPARSE_SIDE_BUCKETS = 960;
export const SPARSE_GLOBAL_OFFSET = SPARSE_SIDE_BUCKETS * 2; // 1920
export const SPARSE_GLOBAL_BUCKETS = 128;
export const SPARSE_BOARD_DIM = SPARSE_GLOBAL_OFFSET + SPARSE_GLOBAL_BUCKETS; // 2048
export const SPARSE_ACTION_DIM = 2048;

export interface SparseToken {
  idx: number;
  val: number;
}

export interface EntityBoardInput {
  sparse: SparseToken[];
  dense: number[]; // length === BOARD_FEATURE_DIM (48)
}

export interface EntityActionInput {
  sparse: SparseToken[];
  dense: number[]; // length === ACTION_FEATURE_DIM (18)
}

function fnv1aHash(str: string): number {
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

function addSideToken(map: Map<number, number>, side: 'p1' | 'p2', key: string, val = 1.0): void {
  const localIdx = fnv1aHash(key) % SPARSE_SIDE_BUCKETS;
  const idx = side === 'p1' ? localIdx : localIdx + SPARSE_SIDE_BUCKETS;
  map.set(idx, (map.get(idx) || 0) + val);
}

function addGlobalToken(map: Map<number, number>, key: string, val = 1.0): void {
  const idx = SPARSE_GLOBAL_OFFSET + (fnv1aHash(key) % SPARSE_GLOBAL_BUCKETS);
  map.set(idx, (map.get(idx) || 0) + val);
}

function mapToTokens(map: Map<number, number>): SparseToken[] {
  const out: SparseToken[] = [];
  for (const [idx, val] of map.entries()) {
    if (Math.abs(val) > 1e-6) {
      out.push({ idx, val: Number(Math.max(-4, Math.min(4, val)).toFixed(4)) });
    }
  }
  out.sort((a, b) => a.idx - b.idx);
  return out;
}

/**
 * Extracts combined Sparse Entity Tokens + 48-dim Dense Features from a live Showdown Battle.
 */
export function extractEntityBoardFeatures(battle: Battle, heuristicAnchor = 0): EntityBoardInput {
  const dense = extractBoardFeatures(battle, heuristicAnchor);
  const map = new Map<number, number>();

  const encodeSide = (sideId: 'p1' | 'p2') => {
    const side = battle[sideId];
    const mons = (side.pokemon || []).slice(0, 4);
    const faintedCount = mons.filter((m: any) => m.fainted).length;
    const fntBucket = Math.min(3, faintedCount);

    for (const m of mons) {
      if (!m || m.fainted) continue;
      const sp = cleanId(m.species?.name || m.baseSpecies?.name || m.name);
      const hpFrac = m.maxhp > 0 ? Math.max(0.05, m.hp / m.maxhp) : 1.0;

      if (m.isActive) {
        addSideToken(map, sideId, `act_sp:${sp}`, hpFrac);
        addSideToken(map, sideId, `act_present:${sp}`, 1.0);
        if (m.volatiles?.['stall']) {
          addSideToken(map, sideId, `act_stall:${sp}`, 1.0);
        }
        // Offensive/speed setup tracker on active species
        const offBoost = Math.max(m.boosts?.atk || 0, m.boosts?.spa || 0);
        const offDrop = Math.min(m.boosts?.atk || 0, m.boosts?.spa || 0);
        if (offBoost >= 1) addSideToken(map, sideId, `boost_pos:${sp}`, Math.min(2, offBoost / 2));
        if (offDrop <= -1) addSideToken(map, sideId, `boost_neg:${sp}`, Math.min(2, -offDrop / 2));
        if ((m.boosts?.spe || 0) >= 1) addSideToken(map, sideId, `spe_pos:${sp}`, 1.0);
      } else {
        addSideToken(map, sideId, `bench_sp:${sp}`, hpFrac);
      }

      // Endgame / Last Respects / Supreme Overlord win-con token
      addSideToken(map, sideId, `wincon:${sp}:fnt${fntBucket}`, hpFrac);

      // Alive item & ability tokens (tracks unconsumed Focus Sash, Chople/Sitrus Berry, Mega Stones, Unburden, etc.)
      if (m.item) addSideToken(map, sideId, `item:${cleanId(m.item)}`, 1.0);
      if (m.ability) addSideToken(map, sideId, `ab:${cleanId(m.ability)}`, 1.0);
      if (m.status) addSideToken(map, sideId, `status:${m.status}:${m.isActive ? 'act' : 'bch'}`, 1.0);
    }

    // Side conditions
    if (side.sideConditions?.['tailwind']) addSideToken(map, sideId, 'cond:tailwind', 1.0);
    if (side.sideConditions?.['reflect']) addSideToken(map, sideId, 'cond:reflect', 1.0);
    if (side.sideConditions?.['lightscreen']) addSideToken(map, sideId, 'cond:lightscreen', 1.0);
    if (side.sideConditions?.['auroraveil']) addSideToken(map, sideId, 'cond:auroraveil', 1.0);
  };

  encodeSide('p1');
  encodeSide('p2');

  // Active head-to-head matchup pairs (symmetric: P1 sees A|B in P1 buckets, P2 sees B|A in P2 buckets!)
  for (const m1 of battle.p1.active || []) {
    if (!m1 || m1.fainted) continue;
    const sp1 = cleanId(m1.species?.name || m1.name);
    for (const m2 of battle.p2.active || []) {
      if (!m2 || m2.fainted) continue;
      const sp2 = cleanId(m2.species?.name || m2.name);
      addSideToken(map, 'p1', `pair:${sp1}|${sp2}`, 0.5);
      addSideToken(map, 'p2', `pair:${sp2}|${sp1}`, 0.5);
    }
  }

  // Symmetric global field tokens
  if (battle.field?.weather) addGlobalToken(map, `weather:${cleanId(battle.field.weather)}`, 1.0);
  if (battle.field?.terrain) addGlobalToken(map, `terrain:${cleanId(battle.field.terrain)}`, 1.0);
  if (battle.field?.pseudoWeather?.['trickroom']) addGlobalToken(map, 'field:trickroom', 1.0);
  const turnBucket = Math.min(4, Math.floor(((battle.turn || 1) - 1) / 3));
  addGlobalToken(map, `turn_b:${turnBucket}`, 1.0);

  return { sparse: mapToTokens(map), dense };
}

/**
 * Extracts EntityBoardInput from a parsed Showdown replay snapshot (closed-log compatible).
 */
export function extractEntityReplayBoard(state: {
  p1Active: Array<{ species: string; hpPct: number; status: string | null; boosts: Record<string, number> }>;
  p2Active: Array<{ species: string; hpPct: number; status: string | null; boosts: Record<string, number> }>;
  p1Bench: Array<{ species: string; hpPct: number }>;
  p2Bench: Array<{ species: string; hpPct: number }>;
  p1Fainted: number;
  p2Fainted: number;
  p1Tailwind: boolean;
  p2Tailwind: boolean;
  p1Screens: number;
  p2Screens: number;
  weather: string | null;
  terrain: string | null;
  trickRoom: boolean;
  turn: number;
  dense: number[];
}): EntityBoardInput {
  const map = new Map<number, number>();
  const f1 = Math.min(3, state.p1Fainted);
  const f2 = Math.min(3, state.p2Fainted);

  for (const m of state.p1Active) {
    const sp = cleanId(m.species);
    const hp = Math.max(0.05, m.hpPct / 100);
    addSideToken(map, 'p1', `act_sp:${sp}`, hp);
    addSideToken(map, 'p1', `act_present:${sp}`, 1.0);
    addSideToken(map, 'p1', `wincon:${sp}:fnt${f1}`, hp);
    if (m.status) addSideToken(map, 'p1', `status:${m.status}:act`, 1.0);
  }
  for (const m of state.p1Bench) {
    const sp = cleanId(m.species);
    const hp = Math.max(0.05, m.hpPct / 100);
    addSideToken(map, 'p1', `bench_sp:${sp}`, hp);
    addSideToken(map, 'p1', `wincon:${sp}:fnt${f1}`, hp);
  }
  for (const m of state.p2Active) {
    const sp = cleanId(m.species);
    const hp = Math.max(0.05, m.hpPct / 100);
    addSideToken(map, 'p2', `act_sp:${sp}`, hp);
    addSideToken(map, 'p2', `act_present:${sp}`, 1.0);
    addSideToken(map, 'p2', `wincon:${sp}:fnt${f2}`, hp);
    if (m.status) addSideToken(map, 'p2', `status:${m.status}:act`, 1.0);
  }
  for (const m of state.p2Bench) {
    const sp = cleanId(m.species);
    const hp = Math.max(0.05, m.hpPct / 100);
    addSideToken(map, 'p2', `bench_sp:${sp}`, hp);
    addSideToken(map, 'p2', `wincon:${sp}:fnt${f2}`, hp);
  }

  for (const m1 of state.p1Active) {
    const sp1 = cleanId(m1.species);
    for (const m2 of state.p2Active) {
      const sp2 = cleanId(m2.species);
      addSideToken(map, 'p1', `pair:${sp1}|${sp2}`, 0.5);
      addSideToken(map, 'p2', `pair:${sp2}|${sp1}`, 0.5);
    }
  }

  if (state.p1Tailwind) addSideToken(map, 'p1', 'cond:tailwind', 1.0);
  if (state.p2Tailwind) addSideToken(map, 'p2', 'cond:tailwind', 1.0);
  if (state.p1Screens > 0) addSideToken(map, 'p1', 'cond:reflect', 1.0);
  if (state.p2Screens > 0) addSideToken(map, 'p2', 'cond:reflect', 1.0);
  if (state.weather) addGlobalToken(map, `weather:${cleanId(state.weather)}`, 1.0);
  if (state.terrain) addGlobalToken(map, `terrain:${cleanId(state.terrain)}`, 1.0);
  if (state.trickRoom) addGlobalToken(map, 'field:trickroom', 1.0);
  addGlobalToken(map, `turn_b:${Math.min(4, Math.floor((state.turn - 1) / 3))}`, 1.0);

  return { sparse: mapToTokens(map), dense: state.dense };
}

/**
 * Exact O(k) P1 <-> P2 zero-sum mirror of EntityBoardInput.
 * Guaranteed involution: mirror(mirror(x)) === x.
 */
export function mirrorEntityBoardFeatures(input: EntityBoardInput): EntityBoardInput {
  const mirroredSparse = input.sparse.map(t => {
    if (t.idx < SPARSE_SIDE_BUCKETS) {
      return { idx: t.idx + SPARSE_SIDE_BUCKETS, val: t.val };
    }
    if (t.idx < SPARSE_GLOBAL_OFFSET) {
      return { idx: t.idx - SPARSE_SIDE_BUCKETS, val: t.val };
    }
    return { idx: t.idx, val: t.val };
  });
  mirroredSparse.sort((a, b) => a.idx - b.idx);

  return {
    sparse: mirroredSparse,
    dense: mirrorBoardFeatures(input.dense)
  };
}

function hashActionBucket(key: string): number {
  return fnv1aHash(key) % SPARSE_ACTION_DIM;
}

/**
 * Extracts entity-aware Sparse Action Tokens + 18-dim Dense Action Features
 * for Listwise Softmax Policy scoring.
 */
export function extractEntityActionFeatures(
  battle: Battle,
  sideId: 'p1' | 'p2',
  jointAction: JointAction,
  heuristicScore = 0
): EntityActionInput {
  const dense = extractActionFeatures(battle, sideId, jointAction, heuristicScore);
  const map = new Map<number, number>();
  const addAct = (key: string, val = 1.0) => {
    const idx = hashActionBucket(key);
    map.set(idx, (map.get(idx) || 0) + val);
  };

  const side = battle[sideId];
  const opp = battle[sideId === 'p1' ? 'p2' : 'p1'];
  const turnBucket = battle.turn <= 1 ? 't1' : battle.turn <= 3 ? 't23' : 'tlate';

  const slotKeys: string[] = [];

  jointAction.slotActions.forEach((sa, sIdx) => {
    const mon = side.active[sIdx];
    const sp = cleanId(mon?.species?.name || mon?.name || 'mon');

    if (sa.isMega) {
      addAct(`mega:${sp}`, 1.0);
      addAct(`mega:${turnBucket}`, 1.0);
    }

    if (sa.type === 'switch') {
      const incoming = sa.switchIndex ? side.pokemon[sa.switchIndex - 1] : null;
      const inSp = cleanId(incoming?.species?.name || incoming?.name || 'bench');
      addAct(`sw_out:${sp}`, 1.0);
      addAct(`sw_in:${inSp}`, 1.0);
      addAct(`sw:${sp}->${inSp}`, 1.0);
      addAct(`sw_t:${turnBucket}:${inSp}`, 0.7);
      slotKeys.push(`sw:${inSp}`);
      return;
    }

    if (sa.type === 'move' && sa.moveId) {
      const mvId = cleanId(sa.moveId);
      const mv = Dex.moves.get(mvId);
      addAct(`mv:${sp}:${mvId}`, 1.0);
      addAct(`mv_t:${turnBucket}:${sp}:${mvId}`, 0.7);
      slotKeys.push(`mv:${mvId}`);

      if (sa.target && sa.target >= 1) {
        const tgt = opp.active[sa.target - 1];
        if (tgt && !tgt.fainted) {
          const tgtSp = cleanId(tgt.species?.name || tgt.name);
          addAct(`mv_vs:${mvId}:${tgtSp}`, 1.0);
          addAct(`sp_mv_vs:${sp}:${mvId}:${tgtSp}`, 0.6);
        }
      } else if (mv && (mv.target === 'allAdjacentFoes' || mv.target === 'allAdjacent')) {
        for (const f of opp.active || []) {
          if (f && !f.fainted) {
            addAct(`spread_vs:${mvId}:${cleanId(f.species?.name || f.name)}`, 0.7);
          }
        }
      }
    }
  });

  if (slotKeys.length === 2) {
    const pairKey = [...slotKeys].sort().join('+');
    addAct(`joint:${pairKey}`, 0.8);
  }

  return { sparse: mapToTokens(map), dense };
}

export { BOARD_FEATURE_DIM, ACTION_FEATURE_DIM };
