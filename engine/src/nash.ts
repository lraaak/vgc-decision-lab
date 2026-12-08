import solver from 'javascript-lp-solver';
import { Battle, Dex } from 'pokemon-showdown';
import { generateLegalJointActions, pruneJointActions, JointAction, PRIORITY_MOVES } from './actions.js';
import { cloneBattle } from './simulator.js';
import { evaluateBoard } from './evaluator.js';
import { calculateDamage } from './calc.js';

export type OpponentProfile = 'nash' | 'aggressive' | 'safe' | 'greedy';
export type ThinkMode = 'fast' | 'deep' | 'ultra';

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

export interface NashTurnResult {
  turn: number;
  p1Actions: NashStrategyAction[];
  p2Actions: NashStrategyAction[];
  payoffMatrix: number[][];
  cellSummaries: CellSummary[][];
  gameValue: number;
  chosenP1Index: number;
  chosenP2Index: number;
  chosenP1Action: JointAction;
  chosenP2Action: JointAction;
  grade: TurnGrade;
  evLoss: number;
  bestCounterIndex: number;
  bestCounterLabel: string;
  opponentProfile?: OpponentProfile;
  nashGameValue?: number;
  nashBestLabel?: string;
  exploitativeGain?: number;
  nashRisk?: number;
}

/**
 * Solves a 2-player zero-sum simultaneous matrix game using Linear Programming.
 * Returns optimal mixed strategy probabilities p (for P1), q (for P2), and game value v.
 */
export function solveZeroSumNash(matrix: number[][]): { p: number[]; q: number[]; gameValue: number } {
  const m = matrix.length;
  if (m === 0) return { p: [], q: [], gameValue: 0 };
  const n = matrix[0].length;
  if (n === 0) return { p: new Array(m).fill(1 / m), q: [], gameValue: 0 };

  // 1x1 base case
  if (m === 1 && n === 1) {
    return { p: [1.0], q: [1.0], gameValue: matrix[0][0] };
  }

  // 1xn base case: P1 only has 1 action, P2 minimizes P1's payoff
  if (m === 1) {
    let minVal = matrix[0][0];
    let minIdx = 0;
    for (let j = 1; j < n; j++) {
      if (matrix[0][j] < minVal) {
        minVal = matrix[0][j];
        minIdx = j;
      }
    }
    const q = new Array(n).fill(0);
    q[minIdx] = 1.0;
    return { p: [1.0], q, gameValue: minVal };
  }

  // mx1 base case: P2 only has 1 action, P1 maximizes payoff
  if (n === 1) {
    let maxVal = matrix[0][0];
    let maxIdx = 0;
    for (let i = 1; i < m; i++) {
      if (matrix[i][0] > maxVal) {
        maxVal = matrix[i][0];
        maxIdx = i;
      }
    }
    const p = new Array(m).fill(0);
    p[maxIdx] = 1.0;
    return { p, q: [1.0], gameValue: maxVal };
  }

  // General m x n zero-sum game
  // Find minimum entry in matrix to ensure shifted matrix M' is strictly positive
  let minElem = matrix[0][0];
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      if (matrix[i][j] < minElem) minElem = matrix[i][j];
    }
  }
  const C = Math.abs(minElem) + 2.0;

  try {
    // 1. Solve Player 1 strategy: minimize sum(x_i) s.t. sum_i M'[i][j] * x_i >= 1
    const modelP1: any = {
      optimize: 'cost',
      opType: 'min',
      constraints: {},
      variables: {}
    };

    for (let j = 0; j < n; j++) {
      modelP1.constraints[`col_${j}`] = { min: 1 };
    }

    for (let i = 0; i < m; i++) {
      const varName = `x_${i}`;
      modelP1.variables[varName] = { cost: 1 };
      for (let j = 0; j < n; j++) {
        modelP1.variables[varName][`col_${j}`] = matrix[i][j] + C;
      }
    }

    const resP1 = solver.Solve(modelP1);
    const sumX = resP1.result;
    const vPrime = sumX > 0 ? 1.0 / sumX : 1.0;

    const p = new Array(m).fill(0);
    let pSum = 0;
    for (let i = 0; i < m; i++) {
      const val = (resP1[`x_${i}`] || 0) * vPrime;
      p[i] = val > 0 ? val : 0;
      pSum += p[i];
    }
    // Normalize p
    if (pSum > 0) {
      for (let i = 0; i < m; i++) p[i] /= pSum;
    } else {
      p.fill(1 / m);
    }
    const gameValue = Number((vPrime - C).toFixed(4));

    // 2. Solve Player 2 strategy: maximize sum(y_j) s.t. sum_j M'[i][j] * y_j <= 1
    const modelP2: any = {
      optimize: 'gain',
      opType: 'max',
      constraints: {},
      variables: {}
    };

    for (let i = 0; i < m; i++) {
      modelP2.constraints[`row_${i}`] = { max: 1 };
    }

    for (let j = 0; j < n; j++) {
      const varName = `y_${j}`;
      modelP2.variables[varName] = { gain: 1 };
      for (let i = 0; i < m; i++) {
        modelP2.variables[varName][`row_${i}`] = matrix[i][j] + C;
      }
    }

    const resP2 = solver.Solve(modelP2);
    const sumY = resP2.result;
    const vPrimeP2 = sumY > 0 ? 1.0 / sumY : 1.0;

    const q = new Array(n).fill(0);
    let qSum = 0;
    for (let j = 0; j < n; j++) {
      const val = (resP2[`y_${j}`] || 0) * vPrimeP2;
      q[j] = val > 0 ? val : 0;
      qSum += q[j];
    }
    // Normalize q
    if (qSum > 0) {
      for (let j = 0; j < n; j++) q[j] /= qSum;
    } else {
      q.fill(1 / n);
    }

    return { p, q, gameValue };
  } catch (err) {
    // Graceful fallback to uniform distribution
    console.warn('[WARN] LP Solver encountered issue, falling back to uniform strategies.', err);
    return {
      p: new Array(m).fill(1 / m),
      q: new Array(n).fill(1 / n),
      gameValue: 0
    };
  }
}

/**
 * Samples an action index according to the given probability distribution.
 * If deterministic is true, picks argmax.
 */
export function sampleAction(probs: number[], deterministic = false): number {
  if (probs.length === 0) return 0;
  if (probs.length === 1) return 0;

  if (deterministic) {
    let maxIdx = 0;
    let maxVal = probs[0];
    for (let i = 1; i < probs.length; i++) {
      if (probs[i] > maxVal) {
        maxVal = probs[i];
        maxIdx = i;
      }
    }
    return maxIdx;
  }

  const r = Math.random();
  let cumulative = 0;
  for (let i = 0; i < probs.length; i++) {
    cumulative += probs[i];
    if (r <= cumulative) return i;
  }
  return probs.length - 1;
}

/**
 * Extracts human-readable @smogon/calc damage descriptions for attacking moves in a cell.
 */
function extractCellCalcDescs(
  battle: Battle,
  a1: JointAction,
  a2: JointAction,
  cache: Map<string, string>
): string[] {
  const descs: string[] = [];

  // P1 attacking moves against P2
  for (let s = 0; s < a1.slotActions.length; s++) {
    const act = a1.slotActions[s];
    if (act.type === 'move') {
      const activeAttacker = battle.p1.active[s];
      if (!activeAttacker || activeAttacker.fainted) continue;

      const moveData = battle.dex.moves.get(act.moveId || act.moveName || '');
      if (!moveData || moveData.category === 'Status' || moveData.basePower <= 0) continue;

      if (act.target && act.target >= 1) {
        const targetMon = battle.p2.active[act.target - 1];
        if (targetMon && !targetMon.fainted) {
          const key = `p1:${activeAttacker.name}:${moveData.name}:${targetMon.name}`;
          let desc = cache.get(key);
          if (!desc) {
            try {
              const res = calculateDamage(activeAttacker, targetMon, moveData.name, battle);
              desc = res.fullDesc;
            } catch {
              desc = `${activeAttacker.name} ${moveData.name} vs. ${targetMon.name}`;
            }
            cache.set(key, desc);
          }
          if (desc && !descs.includes(desc)) descs.push(desc);
        }
      } else if (moveData.target === 'allAdjacentFoes' || moveData.target === 'allAdjacent') {
        for (const foe of battle.p2.active) {
          if (foe && !foe.fainted) {
            const key = `p1:${activeAttacker.name}:${moveData.name}:${foe.name}`;
            let desc = cache.get(key);
            if (!desc) {
              try {
                const res = calculateDamage(activeAttacker, foe, moveData.name, battle);
                desc = res.fullDesc;
              } catch {
                desc = `${activeAttacker.name} ${moveData.name} vs. ${foe.name}`;
              }
              cache.set(key, desc);
            }
            if (desc && !descs.includes(desc)) descs.push(desc);
          }
        }
      }
    }
  }

  // P2 attacking moves against P1
  for (let s = 0; s < a2.slotActions.length; s++) {
    const act = a2.slotActions[s];
    if (act.type === 'move') {
      const activeAttacker = battle.p2.active[s];
      if (!activeAttacker || activeAttacker.fainted) continue;

      const moveData = battle.dex.moves.get(act.moveId || act.moveName || '');
      if (!moveData || moveData.category === 'Status' || moveData.basePower <= 0) continue;

      if (act.target && act.target >= 1) {
        const targetMon = battle.p1.active[act.target - 1];
        if (targetMon && !targetMon.fainted) {
          const key = `p2:${activeAttacker.name}:${moveData.name}:${targetMon.name}`;
          let desc = cache.get(key);
          if (!desc) {
            try {
              const res = calculateDamage(activeAttacker, targetMon, moveData.name, battle);
              desc = res.fullDesc;
            } catch {
              desc = `${activeAttacker.name} ${moveData.name} vs. ${targetMon.name}`;
            }
            cache.set(key, desc);
          }
          if (desc && !descs.includes(desc)) descs.push(desc);
        }
      } else if (moveData.target === 'allAdjacentFoes' || moveData.target === 'allAdjacent') {
        for (const foe of battle.p1.active) {
          if (foe && !foe.fainted) {
            const key = `p2:${activeAttacker.name}:${moveData.name}:${foe.name}`;
            let desc = cache.get(key);
            if (!desc) {
              try {
                const res = calculateDamage(activeAttacker, foe, moveData.name, battle);
                desc = res.fullDesc;
              } catch {
                desc = `${activeAttacker.name} ${moveData.name} vs. ${foe.name}`;
              }
              cache.set(key, desc);
            }
            if (desc && !descs.includes(desc)) descs.push(desc);
          }
        }
      }
    }
  }

  return descs;
}

export interface NashEvaluationOptions {
  kActions?: number;
  rolloutsPerCell?: number;
  deterministic?: boolean;
  depth?: number; // 1 = fast 1-ply Nash, 2 = Selective Beam 2-Turn Lookahead, 3 = Recursive Beam 3-Turn Lookahead
  beamWidth?: number; // How many top rows & cols to refine with Depth-2 search (default 4)
  depth2K?: number; // Subgame size on Turn 2 (3 for fast, 4 for deep)
  depth3Beam?: number; // Recursive beam width at Depth 3 (default 2)
  depth3K?: number; // Subgame size on Turn 3 (default 3)
  playoutTurns?: number; // Optional fast Policy-Guided Playout plies beyond leaf depth (0..3)
  opponentProfile?: OpponentProfile; // Human playstyle modeling ('nash' | 'aggressive' | 'safe' | 'greedy')
}

const PROTECT_IDS = new Set(['protect', 'detect', 'spikyshield', 'banefulbunker', 'silktrap', 'wideguard']);
const SETUP_IDS = new Set([
  'nastyplot', 'calmmind', 'swordsdance', 'dragondance', 'tailwind', 'trickroom', 'bulkup', 'irondefense'
]);
const SUPPORT_IDS = new Set(['fakeout', 'wideguard', 'followme', 'ragepowder', 'helpinghand', 'icywind', 'electroweb']);

/**
 * Computes a calibrated playstyle preference bias for a candidate opponent joint action.
 * Used inside Quantal Response Equilibrium (QRE) to model realistic human archetypes.
 */
function getActionProfileBias(act: JointAction, profile: OpponentProfile): number {
  if (profile === 'nash') return 0;

  let attacks = 0;
  let protects = 0;
  let switches = 0;
  let setups = 0;
  let priorities = 0;
  let supports = 0;
  let nonSuckerStrongAttacks = 0;

  for (const sa of act.slotActions) {
    if (sa.type === 'switch') {
      switches++;
      continue;
    }
    if (sa.type !== 'move' || !sa.moveId) continue;
    const id = sa.moveId;
    if (PROTECT_IDS.has(id)) protects++;
    if (SETUP_IDS.has(id)) setups++;
    if (SUPPORT_IDS.has(id)) supports++;
    if (PRIORITY_MOVES.has(id)) priorities++;

    const move = Dex.moves.get(id);
    if (move && move.category !== 'Status' && move.basePower > 0) {
      attacks++;
      if (id !== 'suckerpunch' && move.basePower >= 80) {
        nonSuckerStrongAttacks++;
      }
    }
  }

  if (profile === 'aggressive') {
    let bias = 0;
    if (attacks >= 2) bias += 0.22;
    else if (attacks === 1) bias += 0.08;
    bias += priorities * 0.07;
    bias -= switches * 0.13;
    bias -= protects * 0.09;
    bias -= setups * 0.05;
    return bias;
  }

  if (profile === 'safe') {
    let bias = 0;
    if (protects === 1) bias += 0.16;
    else if (protects >= 2) bias += 0.06;
    bias += switches * 0.12;
    bias += supports * 0.12;
    if (attacks >= 2 && protects === 0 && switches === 0) bias -= 0.14;
    return bias;
  }

  if (profile === 'greedy') {
    let bias = 0;
    bias += setups * 0.26;
    bias += nonSuckerStrongAttacks * 0.08;
    if (protects >= 2 || switches >= 2) bias -= 0.14;
    return bias;
  }

  return 0;
}

/**
 * Solves a payoff matrix using either Pure Nash Equilibrium or Quantal Response Equilibrium (QRE)
 * against a modeled human opponent archetype, returning the exploitative counter-play + Nash Risk Check.
 */
export function solveMatrixWithProfile(
  payoffMatrix: number[][],
  p1Top: JointAction[],
  p2Top: JointAction[],
  opponentProfile: OpponentProfile = 'nash',
  deterministic = false
): {
  p1Actions: NashStrategyAction[];
  p2Actions: NashStrategyAction[];
  gameValue: number;
  nashGameValue: number;
  nashBestLabel: string;
  exploitativeGain: number;
  nashRisk: number;
  chosenP1Index: number;
  chosenP2Index: number;
  grade: TurnGrade;
  evLoss: number;
  bestCounterIndex: number;
  bestCounterLabel: string;
} {
  const m = p1Top.length;
  const n = p2Top.length;

  // 1. Always compute exact zero-sum Nash baseline first
  const { p: pNash, q: qNash, gameValue: nashGameValue } = solveZeroSumNash(payoffMatrix);

  let bestNashIdx = 0;
  for (let i = 1; i < m; i++) {
    if (pNash[i] > pNash[bestNashIdx]) bestNashIdx = i;
  }
  const nashBestLabel = p1Top[bestNashIdx]?.label || '';

  // 2. Build Opponent Distribution qModel (Pure Nash or QRE with human playstyle bias)
  let qModel = qNash;
  let pModel = pNash;
  let effectiveGameValue = nashGameValue;

  if (opponentProfile !== 'nash' && m > 0 && n > 0) {
    const lambdaOpp = opponentProfile === 'safe' ? 5.0 : 4.5;
    const oppUtilities: number[] = [];

    for (let j = 0; j < n; j++) {
      // Opponent's baseline EV against P1's Nash mix (P2 maximizes -M)
      let evP2 = 0;
      for (let i = 0; i < m; i++) {
        evP2 += -(pNash[i] || 0) * payoffMatrix[i][j];
      }
      const bias = getActionProfileBias(p2Top[j], opponentProfile);
      oppUtilities.push(evP2 + bias);
    }

    const maxUtil = Math.max(...oppUtilities);
    const expOpp = oppUtilities.map(u => Math.exp(lambdaOpp * (u - maxUtil)));
    const sumOpp = expOpp.reduce((a, b) => a + b, 0) || 1;
    qModel = expOpp.map(v => v / sumOpp);

    // Compute P1's EV against the modeled human opponent
    const p1Evs: number[] = [];
    for (let i = 0; i < m; i++) {
      let ev = 0;
      for (let j = 0; j < n; j++) {
        ev += qModel[j] * payoffMatrix[i][j];
      }
      p1Evs.push(ev);
    }

    const maxP1Ev = Math.max(...p1Evs);
    effectiveGameValue = Number(maxP1Ev.toFixed(4));

    // Concentrate P1 weights sharply on the best exploitative response(s)
    const lambdaP1 = 12.0;
    const expP1 = p1Evs.map(ev => Math.exp(lambdaP1 * (ev - maxP1Ev)));
    const sumP1 = expP1.reduce((a, b) => a + b, 0) || 1;
    pModel = expP1.map(v => v / sumP1);
  }

  // 3. Choose actions (for non-Nash profiles, always pick the #1 exploitative best response)
  const chosenP1Index = opponentProfile === 'nash'
    ? sampleAction(pModel, deterministic)
    : pModel.indexOf(Math.max(...pModel));
  const chosenP2Index = sampleAction(qModel, deterministic);

  // 4. Compute EV & EV Loss for every candidate P1 action against qModel
  const p1Actions: NashStrategyAction[] = p1Top.map((act, i) => {
    let ev = 0;
    for (let j = 0; j < n; j++) {
      ev += (qModel[j] || 0) * payoffMatrix[i][j];
    }
    const evLoss = Number((ev - effectiveGameValue).toFixed(4));
    return {
      id: act.id,
      label: act.label,
      prob: Number(pModel[i].toFixed(4)),
      ev: Number(ev.toFixed(4)),
      evLoss
    };
  });

  const chosenActionEVLoss = p1Actions[chosenP1Index]?.evLoss ?? 0;
  const chosenActionProb = pModel[chosenP1Index] || 0;

  let grade: TurnGrade = 'Best';
  if (chosenActionEVLoss >= -0.02 || chosenActionProb >= 0.10) {
    grade = 'Best';
  } else if (chosenActionEVLoss >= -0.10) {
    grade = 'Inaccuracy';
  } else {
    grade = 'Blunder';
  }

  // 5. Nash Risk Check for the chosen play: how does it perform if opponent actually plays Pro/Nash?
  let chosenEvVsNash = 0;
  for (let j = 0; j < n; j++) {
    chosenEvVsNash += (qNash[j] || 0) * payoffMatrix[chosenP1Index][j];
  }
  const chosenEvVsModel = p1Actions[chosenP1Index]?.ev ?? effectiveGameValue;
  const exploitativeGain = Number((chosenEvVsModel - nashGameValue).toFixed(4));
  const nashRisk = Number((chosenEvVsNash - nashGameValue).toFixed(4));

  // 6. Punishing Counter-Play Identification
  let bestCounterIndex = 0;
  let minPayoffAgainstChosen = payoffMatrix[chosenP1Index][0];
  for (let j = 1; j < n; j++) {
    if (payoffMatrix[chosenP1Index][j] < minPayoffAgainstChosen) {
      minPayoffAgainstChosen = payoffMatrix[chosenP1Index][j];
      bestCounterIndex = j;
    }
  }
  const bestCounterLabel = p2Top[bestCounterIndex]?.label || 'Opponent Counter';

  // Compute P2 per-action EV and EV Loss (from P2's maximizing perspective = -payoffMatrix)
  const p2Evs: number[] = [];
  for (let j = 0; j < n; j++) {
    let evP2 = 0;
    for (let i = 0; i < m; i++) {
      evP2 += -(pModel[i] || 0) * payoffMatrix[i][j];
    }
    p2Evs.push(evP2);
  }
  const bestP2Ev = p2Evs.length > 0 ? Math.max(...p2Evs) : 0;

  const p2Actions: NashStrategyAction[] = p2Top.map((act, idx) => {
    const ev = p2Evs[idx] ?? 0;
    const evLoss = Number(Math.min(0, ev - bestP2Ev).toFixed(4));
    return {
      id: act.id,
      label: act.label,
      prob: Number(qModel[idx].toFixed(4)),
      ev: Number(ev.toFixed(4)),
      evLoss
    };
  });

  return {
    p1Actions,
    p2Actions,
    gameValue: effectiveGameValue,
    nashGameValue,
    nashBestLabel,
    exploitativeGain,
    nashRisk,
    chosenP1Index,
    chosenP2Index,
    grade,
    evLoss: chosenActionEVLoss,
    bestCounterIndex,
    bestCounterLabel
  };
}

/**
 * Evaluates every legal forced switch (after a KO or U-turn/Volt Switch) and selects the best
 * replacement using live clone evaluation (captures Intimidate, Weather/Terrain triggers, and active threats).
 */
export function chooseBestForcedSwitch(battle: Battle, sideId: 'p1' | 'p2'): string {
  const actions = generateLegalJointActions(battle, sideId);
  if (actions.length === 0) return 'pass';
  if (actions.length === 1) return actions[0].id;

  const otherSideId = sideId === 'p1' ? 'p2' : 'p1';
  const otherNeedsSwitch = battle[otherSideId].requestState === 'switch';
  const otherFallback = otherNeedsSwitch
    ? (generateLegalJointActions(battle, otherSideId)[0]?.id || 'pass')
    : null;

  let bestId = actions[0].id;
  let bestVal = -Infinity;

  for (const act of actions) {
    const clone = cloneBattle(battle);
    const ok = clone.choose(sideId, act.id);
    if (!ok) continue;
    if (otherNeedsSwitch && otherFallback) {
      clone.choose(otherSideId, otherFallback);
    }

    const rawScore = evaluateBoard(clone);
    const sideScore = sideId === 'p1' ? rawScore : -rawScore;
    if (sideScore > bestVal) {
      bestVal = sideScore;
      bestId = act.id;
    }
  }

  return bestId;
}

/**
 * Resolves any pending forced-switch prompts inside a cloned rollout so Turn 2 evaluation
 * starts from a clean simultaneous move state (with Intimidate/Weather/Terrain already triggered).
 */
function resolveForcedSwitchesInClone(clone: Battle): void {
  let guard = 0;
  while (!clone.ended && guard < 4) {
    guard++;
    const p1Req = clone.p1.requestState;
    const p2Req = clone.p2.requestState;

    if (p1Req === 'move' && p2Req === 'move') break;
    if (!p1Req && !p2Req) {
      clone.commitChoices();
      continue;
    }

    if (p1Req === 'switch') {
      const sw = chooseBestForcedSwitch(clone, 'p1');
      if (!clone.choose('p1', sw)) clone.p1.autoChoose();
    }
    if (p2Req === 'switch') {
      const sw = chooseBestForcedSwitch(clone, 'p2');
      if (!clone.choose('p2', sw)) clone.p2.autoChoose();
    }
  }
}

/**
 * Fast Policy-Guided Playout: advances a cloned battle `turns` extra plies using
 * the top Policy-Prior-ranked joint action for each side (1 branch/ply), then evaluates
 * the resulting board. Catches Tailwind/Trick Room expiry, Protect loops, status chip, and
 * 2v2 endgame cleanups at minimal CPU cost.
 */
function runPolicyGuidedPlayout(battle: Battle, turns: number): number {
  if (battle.ended || turns <= 0) return evaluateBoard(battle);

  const sim = cloneBattle(battle);
  for (let t = 0; t < turns && !sim.ended; t++) {
    resolveForcedSwitchesInClone(sim);
    if (sim.ended) break;
    if (sim.p1.requestState !== 'move' || sim.p2.requestState !== 'move') break;

    const p1Legal = generateLegalJointActions(sim, 'p1');
    const p2Legal = generateLegalJointActions(sim, 'p2');
    if (p1Legal.length === 0 || p2Legal.length === 0) break;

    const p1Best = pruneJointActions(sim, 'p1', p1Legal, 1)[0];
    const p2Best = pruneJointActions(sim, 'p2', p2Legal, 1)[0];
    if (!p1Best || !p2Best) break;

    if (!sim.choose('p1', p1Best.id)) sim.p1.autoChoose();
    if (!sim.choose('p2', p2Best.id)) sim.p2.autoChoose();
    resolveForcedSwitchesInClone(sim);
  }

  return evaluateBoard(sim);
}

/**
 * Evaluates the current normal turn as a simultaneous zero-sum matrix game,
 * optionally refining the top contending cells with Recursive Beam Depth-2 / Depth-3 Nash lookahead
 * and Policy-Guided Playouts (up to 5 turns ahead!), solves for Mixed Nash Equilibrium,
 * performs Turn Grading, and selects chosen actions.
 */
export function evaluateTurnNash(
  battle: Battle,
  options: NashEvaluationOptions = {}
): NashTurnResult {
  const kActions = options.kActions || 8;
  const rolloutsPerCell = options.rolloutsPerCell || 3;
  const deterministic = options.deterministic || false;
  const depth = options.depth ?? 2;
  const beamWidth = options.beamWidth ?? 4;
  const depth2K = options.depth2K ?? 3;
  const depth3Beam = options.depth3Beam ?? 2;
  const depth3K = options.depth3K ?? 3;
  const playoutTurns = options.playoutTurns ?? 0;
  const opponentProfile = options.opponentProfile ?? 'nash';

  // 1. Generate and prune top candidate actions
  const p1Raw = generateLegalJointActions(battle, 'p1');
  const p2Raw = generateLegalJointActions(battle, 'p2');

  const p1Top = pruneJointActions(battle, 'p1', p1Raw, kActions);
  const p2Top = pruneJointActions(battle, 'p2', p2Raw, kActions);

  const m = p1Top.length;
  const n = p2Top.length;

  const payoffMatrix: number[][] = [];
  const cellSummaries: CellSummary[][] = [];
  const representativeClones: (Battle | null)[][] = [];
  const calcCache = new Map<string, string>();

  // Snapshot before rollouts to compare outcomes
  const p1MonsBefore = battle.p1.pokemon.map((p: any) => ({ name: p.name, fainted: p.fainted }));
  const p2MonsBefore = battle.p2.pokemon.map((p: any) => ({ name: p.name, fainted: p.fainted }));
  const weatherBefore = battle.field.weather;

  // 2. Pass 1: Explore m x n matrix cells with multi-rollout averaging
  for (let i = 0; i < m; i++) {
    const rowScores: number[] = [];
    const rowSummaries: CellSummary[] = [];
    const rowClones: (Battle | null)[] = [];

    for (let j = 0; j < n; j++) {
      const a1 = p1Top[i];
      const a2 = p2Top[j];

      const rolloutResults: { score: number; clone: Battle }[] = [];

      for (let r = 0; r < rolloutsPerCell; r++) {
        const clone = cloneBattle(battle);
        clone.choose('p1', a1.id);
        clone.choose('p2', a2.id);

        // If a KO triggered a forced switch, bring in the smartest bench Pokémon before scoring
        if (!clone.ended && (clone.p1.requestState === 'switch' || clone.p2.requestState === 'switch')) {
          resolveForcedSwitchesInClone(clone);
        }

        const score = evaluateBoard(clone);
        rolloutResults.push({ score, clone });
      }

      const avgScore = Number(
        (rolloutResults.reduce((s, x) => s + x.score, 0) / rolloutResults.length).toFixed(4)
      );
      rowScores.push(avgScore);

      // Pick the median rollout clone as the representative post-Turn-1 board for summaries & Depth-2 search
      rolloutResults.sort((a, b) => a.score - b.score);
      const medianClone = rolloutResults[Math.floor(rolloutResults.length / 2)]?.clone || null;
      rowClones.push(medianClone);

      // Track KOs and events from medianClone
      const p1KOs: string[] = [];
      const p2KOs: string[] = [];
      let notes = '';

      if (medianClone) {
        medianClone.p1.pokemon.forEach((p: any, idx: number) => {
          if (!p1MonsBefore[idx].fainted && p.fainted) {
            p1KOs.push(p.name);
          }
        });
        medianClone.p2.pokemon.forEach((p: any, idx: number) => {
          if (!p2MonsBefore[idx].fainted && p.fainted) {
            p2KOs.push(p.name);
          }
        });

        if (medianClone.field.weather && medianClone.field.weather !== weatherBefore) {
          notes = `Weather -> ${medianClone.field.weather}`;
        }
        if (medianClone.p1.sideConditions['tailwind'] && !battle.p1.sideConditions['tailwind']) {
          notes = notes ? `${notes}, Tailwind set` : 'Tailwind set';
        }
      }

      const calcDescs = depth >= 2 ? extractCellCalcDescs(battle, a1, a2, calcCache) : [];

      rowSummaries.push({
        p1KOs,
        p2KOs,
        score: avgScore,
        notes: notes || undefined,
        calcDescs: calcDescs.length > 0 ? calcDescs : undefined
      });
    }

    payoffMatrix.push(rowScores);
    cellSummaries.push(rowSummaries);
    representativeClones.push(rowClones);
  }

  // 2b. Pass 2: Selective Beam Depth-2 Nash Refinement (eliminates 1-turn myopia / Protect spam)
  if (depth >= 2 && m > 1 && n > 1) {
    const pass1 = solveZeroSumNash(payoffMatrix);

    // Rank P1 rows by Pass-1 EV against q + prioritize Nash support rows
    const p1Ranked = Array.from({ length: m }, (_, i) => {
      let ev = 0;
      for (let j = 0; j < n; j++) ev += (pass1.q[j] || 0) * payoffMatrix[i][j];
      return { idx: i, ev, prob: pass1.p[i] || 0 };
    }).sort((a, b) => (b.prob > 0.01 ? 1 : 0) - (a.prob > 0.01 ? 1 : 0) || b.ev - a.ev);

    // Rank P2 cols by Pass-1 EV against p (P2 minimizes) + prioritize Nash support cols
    const p2Ranked = Array.from({ length: n }, (_, j) => {
      let ev = 0;
      for (let i = 0; i < m; i++) ev += (pass1.p[i] || 0) * payoffMatrix[i][j];
      return { idx: j, ev, prob: pass1.q[j] || 0 };
    }).sort((a, b) => (b.prob > 0.01 ? 1 : 0) - (a.prob > 0.01 ? 1 : 0) || a.ev - b.ev);

    const topP1Rows = p1Ranked.slice(0, Math.min(beamWidth, m)).map(x => x.idx);
    const topP2Cols = p2Ranked.slice(0, Math.min(beamWidth, n)).map(x => x.idx);

    for (const i of topP1Rows) {
      for (const j of topP2Cols) {
        const nextClone = representativeClones[i]?.[j];
        if (!nextClone || nextClone.ended) continue;
        if (nextClone.p1.requestState !== 'move' || nextClone.p2.requestState !== 'move') continue;

        // Solve compact Turn-2 (or recursive Turn-3!) Nash subgame
        const childDepth = depth >= 3 ? depth - 1 : 1;
        const turn2Res = evaluateTurnNash(nextClone, {
          kActions: depth2K,
          rolloutsPerCell: 1,
          deterministic: true,
          depth: childDepth,
          beamWidth: depth3Beam,
          depth2K: depth3K,
          playoutTurns: childDepth === 1 ? playoutTurns : 0
        });

        let continuationVal = turn2Res.gameValue;
        // If we stopped at Depth-2 (or Depth-3 returned a leaf) and playouts were requested at leaf,
        // leaf calls already blended playouts; for depth === 1 leaves we handle playouts below.
        const blended = Number((0.30 * payoffMatrix[i][j] + 0.70 * continuationVal).toFixed(4));
        payoffMatrix[i][j] = blended;
        cellSummaries[i][j].score = blended;
      }
    }
  } else if (depth === 1 && playoutTurns > 0 && m > 0 && n > 0) {
    // At leaf depth with Policy-Guided Playouts enabled, extend the top Nash-relevant cells
    const pass1 = solveZeroSumNash(payoffMatrix);
    const topRows = Array.from({ length: m }, (_, i) => i)
      .sort((a, b) => (pass1.p[b] || 0) - (pass1.p[a] || 0))
      .slice(0, Math.min(2, m));
    const topCols = Array.from({ length: n }, (_, j) => j)
      .sort((a, b) => (pass1.q[b] || 0) - (pass1.q[a] || 0))
      .slice(0, Math.min(2, n));

    for (const i of topRows) {
      for (const j of topCols) {
        const nextClone = representativeClones[i]?.[j];
        if (!nextClone || nextClone.ended) continue;
        const playoutVal = runPolicyGuidedPlayout(nextClone, playoutTurns);
        const blended = Number((0.65 * payoffMatrix[i][j] + 0.35 * playoutVal).toFixed(4));
        payoffMatrix[i][j] = blended;
        cellSummaries[i][j].score = blended;
      }
    }
  }

  // 3. Solve with selected Opponent Profile (Pure Nash or QRE Human Archetype)
  const solved = solveMatrixWithProfile(
    payoffMatrix,
    p1Top,
    p2Top,
    opponentProfile,
    deterministic
  );

  return {
    turn: battle.turn,
    p1Actions: solved.p1Actions,
    p2Actions: solved.p2Actions,
    payoffMatrix,
    cellSummaries,
    gameValue: solved.gameValue,
    chosenP1Index: solved.chosenP1Index,
    chosenP2Index: solved.chosenP2Index,
    chosenP1Action: p1Top[solved.chosenP1Index],
    chosenP2Action: p2Top[solved.chosenP2Index],
    grade: solved.grade,
    evLoss: solved.evLoss,
    bestCounterIndex: solved.bestCounterIndex,
    bestCounterLabel: solved.bestCounterLabel,
    opponentProfile,
    nashGameValue: solved.nashGameValue,
    nashBestLabel: solved.nashBestLabel,
    exploitativeGain: solved.exploitativeGain,
    nashRisk: solved.nashRisk
  };
}
