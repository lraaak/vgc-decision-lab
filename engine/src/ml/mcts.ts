import { Battle } from 'pokemon-showdown';
import {
  generateLegalJointActions,
  pruneJointActions,
  scoreJointAction,
  JointAction
} from '../actions.js';
import { cloneBattle } from '../simulator.js';
import { evaluateBoard } from '../evaluator.js';
import { chooseBestForcedSwitch } from '../nash.js';
import { extractEntityActionFeatures } from './entity-features.js';
import { getNNUEPolicyModel } from './model-loader.js';
import { softmax } from './policy-net.js';

export interface MCTSOptions {
  simulations?: number;     // Number of PUCT tree simulations per turn (default 64)
  maxActions?: number;      // Candidate actions per side at each node (default 10)
  cPuct?: number;           // Exploration constant (default 1.35)
  maxDepth?: number;        // Max tree depth (default 5 turns)
  dirichletEps?: number;    // Root exploration noise weight (0.25 for self-play, 0 for eval)
  temperature?: number;     // Action sampling temperature (1.0 early self-play, 0 deterministic)
}

export interface MCTSResult {
  p1Actions: JointAction[];
  p2Actions: JointAction[];
  p1Probs: number[];        // Normalized visit distribution (true RL policy target for P1)
  p2Probs: number[];        // Normalized visit distribution (true RL policy target for P2)
  p1Q: number[];            // Mean backed-up value per P1 action
  p2Q: number[];            // Mean backed-up value per P2 action (from P2's perspective)
  rootValue: number;        // Search-backed expected value for P1 in [-1, 1]
  chosenP1Index: number;
  chosenP2Index: number;
  chosenP1Action: JointAction;
  chosenP2Action: JointAction;
  maxDepthReached: number;
  simsCompleted: number;
}

interface MCTSNode {
  battle: Battle;
  depth: number;
  totalVisits: number;
  p1Actions: JointAction[];
  p2Actions: JointAction[];
  p1Priors: number[];
  p2Priors: number[];
  p1Visits: number[];
  p2Visits: number[];
  p1ValueSum: number[];
  p2ValueSum: number[];
  children: Map<string, MCTSNode>; // key = `${i}_${j}`
}

function resolveForcedSwitches(clone: Battle): void {
  let guard = 0;
  while (!clone.ended && guard < 4) {
    guard++;
    const r1 = clone.p1.requestState;
    const r2 = clone.p2.requestState;
    if (r1 === 'move' && r2 === 'move') break;
    if (!r1 && !r2) {
      clone.commitChoices();
      continue;
    }
    if (r1 === 'switch') {
      const sw = chooseBestForcedSwitch(clone, 'p1');
      if (!clone.choose('p1', sw)) clone.p1.autoChoose();
    }
    if (r2 === 'switch') {
      const sw = chooseBestForcedSwitch(clone, 'p2');
      if (!clone.choose('p2', sw)) clone.p2.autoChoose();
    }
  }
}

/**
 * Samples simple approximate Gamma/Dirichlet noise for root exploration during RL self-play.
 */
function addDirichletNoise(priors: number[], eps: number): number[] {
  if (eps <= 0 || priors.length <= 1) return priors;
  // Gamma(alpha=0.35) approximation via -log(u)^2.2
  const noise = priors.map(() => {
    const u = Math.max(1e-6, Math.random());
    return Math.pow(-Math.log(u), 2.0);
  });
  const sum = noise.reduce((a, b) => a + b, 0) || 1;
  return priors.map((p, i) => (1 - eps) * p + eps * (noise[i] / sum));
}

function computeActionPriors(
  battle: Battle,
  sideId: 'p1' | 'p2',
  maxActions: number
): { actions: JointAction[]; priors: number[] } {
  const legal = generateLegalJointActions(battle, sideId);
  if (legal.length === 0) return { actions: [], priors: [] };

  const candidates = pruneJointActions(battle, sideId, legal, maxActions);
  const nnuePolicy = getNNUEPolicyModel();

  if (nnuePolicy) {
    try {
      const logits = candidates.map(a => {
        const base = a.score ?? scoreJointAction(battle, sideId, a);
        const feat = extractEntityActionFeatures(battle, sideId, a, base);
        return nnuePolicy.scoreAction(feat);
      });
      return { actions: candidates, priors: softmax(logits, 1.0) };
    } catch {
      // fallback to score softmax
    }
  }

  // Fallback softmax over heuristic scores (normalized to temperature ~65)
  const scores = candidates.map(a => (a.score ?? 0) / 65);
  return { actions: candidates, priors: softmax(scores, 1.0) };
}

function createNode(battle: Battle, depth: number, maxActions: number, dirichletEps = 0): MCTSNode {
  const p1 = computeActionPriors(battle, 'p1', maxActions);
  const p2 = computeActionPriors(battle, 'p2', maxActions);
  return {
    battle,
    depth,
    totalVisits: 0,
    p1Actions: p1.actions,
    p2Actions: p2.actions,
    p1Priors: addDirichletNoise(p1.priors, dirichletEps),
    p2Priors: addDirichletNoise(p2.priors, dirichletEps),
    p1Visits: new Array(p1.actions.length).fill(0),
    p2Visits: new Array(p2.actions.length).fill(0),
    p1ValueSum: new Array(p1.actions.length).fill(0),
    p2ValueSum: new Array(p2.actions.length).fill(0),
    children: new Map()
  };
}

function selectPuctIndex(
  priors: number[],
  visits: number[],
  valueSums: number[],
  totalVisits: number,
  cPuct: number
): number {
  const sqrtN = Math.sqrt(Math.max(1, totalVisits));
  let bestIdx = 0;
  let bestScore = -Infinity;

  for (let i = 0; i < priors.length; i++) {
    const q = visits[i] > 0 ? valueSums[i] / visits[i] : 0;
    const u = cPuct * priors[i] * (sqrtN / (1 + visits[i]));
    // Tiny tiebreak jitter
    const score = q + u + Math.random() * 1e-6;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function sampleByTemperature(visits: number[], temperature: number): { probs: number[]; chosenIdx: number } {
  const n = visits.length;
  if (n === 0) return { probs: [], chosenIdx: 0 };

  const total = visits.reduce((a, b) => a + b, 0);
  if (total === 0) {
    return { probs: new Array(n).fill(1 / n), chosenIdx: 0 };
  }

  const rawProbs = visits.map(v => v / total);

  if (temperature <= 0.05) {
    let bestIdx = 0;
    for (let i = 1; i < n; i++) if (visits[i] > visits[bestIdx]) bestIdx = i;
    return { probs: rawProbs, chosenIdx: bestIdx };
  }

  const powered = visits.map(v => Math.pow(v, 1 / temperature));
  const pSum = powered.reduce((a, b) => a + b, 0) || 1;
  const sampProbs = powered.map(p => p / pSum);

  let r = Math.random();
  let chosenIdx = n - 1;
  for (let i = 0; i < n; i++) {
    r -= sampProbs[i];
    if (r <= 0) {
      chosenIdx = i;
      break;
    }
  }

  return { probs: rawProbs, chosenIdx };
}

/**
 * AlphaZero Simultaneous PUCT-MCTS for VGC Doubles.
 * Explores 2-6 turns deep along high-priority branches using decoupled P1/P2 PUCT selection,
 * guided by EntityPolicyNet priors and evaluated at leaves by EntityNNUE.
 * Never mutates the parent Battle instance.
 */
export function runSimultaneousMCTS(battle: Battle, options: MCTSOptions = {}): MCTSResult {
  const simulations = options.simulations ?? 64;
  const maxActions = options.maxActions ?? 10;
  const cPuct = options.cPuct ?? 1.35;
  const maxDepth = options.maxDepth ?? 5;
  const dirichletEps = options.dirichletEps ?? 0;
  const temperature = options.temperature ?? 0;

  const root = createNode(battle, 0, maxActions, dirichletEps);
  let maxDepthReached = 0;
  let simsCompleted = 0;

  if (root.p1Actions.length === 0 || root.p2Actions.length === 0) {
    const fallback: JointAction = { id: 'pass, pass', label: 'Pass', slotActions: [] };
    return {
      p1Actions: root.p1Actions.length ? root.p1Actions : [fallback],
      p2Actions: root.p2Actions.length ? root.p2Actions : [fallback],
      p1Probs: [1],
      p2Probs: [1],
      p1Q: [0],
      p2Q: [0],
      rootValue: evaluateBoard(battle),
      chosenP1Index: 0,
      chosenP2Index: 0,
      chosenP1Action: root.p1Actions[0] || fallback,
      chosenP2Action: root.p2Actions[0] || fallback,
      maxDepthReached: 0,
      simsCompleted: 0
    };
  }

  for (let sim = 0; sim < simulations; sim++) {
    const pathNodes: Array<{ node: MCTSNode; i: number; j: number }> = [];
    let curr = root;
    let leafValue = 0;

    while (true) {
      const i = selectPuctIndex(curr.p1Priors, curr.p1Visits, curr.p1ValueSum, curr.totalVisits, cPuct);
      const j = selectPuctIndex(curr.p2Priors, curr.p2Visits, curr.p2ValueSum, curr.totalVisits, cPuct);
      pathNodes.push({ node: curr, i, j });

      const key = `${i}_${j}`;
      const existingChild = curr.children.get(key);

      if (existingChild && curr.depth + 1 < maxDepth && !existingChild.battle.ended) {
        curr = existingChild;
        if (curr.depth > maxDepthReached) maxDepthReached = curr.depth;
        continue;
      }

      // Expand leaf by cloning & advancing 1 simultaneous turn in Showdown
      const nextClone = cloneBattle(curr.battle);
      const ok1 = nextClone.choose('p1', curr.p1Actions[i].id);
      if (!ok1) nextClone.p1.autoChoose();
      const ok2 = nextClone.choose('p2', curr.p2Actions[j].id);
      if (!ok2) nextClone.p2.autoChoose();
      resolveForcedSwitches(nextClone);

      leafValue = evaluateBoard(nextClone);
      const nextDepth = curr.depth + 1;
      if (nextDepth > maxDepthReached) maxDepthReached = nextDepth;

      // Expand into tree node if non-terminal, within maxDepth, and move phase is active
      if (
        !existingChild &&
        !nextClone.ended &&
        nextDepth < maxDepth &&
        nextClone.p1.requestState === 'move' &&
        nextClone.p2.requestState === 'move'
      ) {
        // Use compact branching (max 6 actions) at deeper internal nodes for speed
        const childMaxK = nextDepth >= 2 ? Math.min(5, maxActions) : Math.min(7, maxActions);
        const childNode = createNode(nextClone, nextDepth, childMaxK, 0);
        if (childNode.p1Actions.length > 0 && childNode.p2Actions.length > 0) {
          curr.children.set(key, childNode);
        }
      }
      break;
    }

    // Backpropagate zero-sum value (+v for P1, -v for P2)
    for (let p = pathNodes.length - 1; p >= 0; p--) {
      const { node, i, j } = pathNodes[p];
      node.totalVisits++;
      node.p1Visits[i]++;
      node.p2Visits[j]++;
      node.p1ValueSum[i] += leafValue;
      node.p2ValueSum[j] -= leafValue;
    }
    simsCompleted++;
  }

  const p1Q = root.p1Visits.map((v, i) => (v > 0 ? Number((root.p1ValueSum[i] / v).toFixed(4)) : 0));
  const p2Q = root.p2Visits.map((v, j) => (v > 0 ? Number((root.p2ValueSum[j] / v).toFixed(4)) : 0));

  const s1 = sampleByTemperature(root.p1Visits, temperature);
  const s2 = sampleByTemperature(root.p2Visits, temperature);

  // Expected root value = visit-weighted average of P1 Q values
  let rootVal = 0;
  for (let i = 0; i < s1.probs.length; i++) rootVal += s1.probs[i] * p1Q[i];

  return {
    p1Actions: root.p1Actions,
    p2Actions: root.p2Actions,
    p1Probs: s1.probs.map(p => Number(p.toFixed(4))),
    p2Probs: s2.probs.map(p => Number(p.toFixed(4))),
    p1Q,
    p2Q,
    rootValue: Number(rootVal.toFixed(4)),
    chosenP1Index: s1.chosenIdx,
    chosenP2Index: s2.chosenIdx,
    chosenP1Action: root.p1Actions[s1.chosenIdx],
    chosenP2Action: root.p2Actions[s2.chosenIdx],
    maxDepthReached,
    simsCompleted
  };
}
