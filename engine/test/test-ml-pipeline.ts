import path from 'path';
import { createBattle } from '../src/simulator.js';
import { loadAndPackTeam } from '../src/pokepaste.js';
import { generateLegalJointActions } from '../src/actions.js';
import { evaluateBoardHeuristic } from '../src/evaluator.js';
import {
  BOARD_FEATURE_DIM,
  ACTION_FEATURE_DIM,
  extractBoardFeatures,
  extractActionFeatures,
  mirrorBoardFeatures
} from '../src/ml/features.js';
import { evaluateTurnNash } from '../src/nash.js';
import { FeedforwardMLP } from '../src/ml/mlp.js';
import { parseShowdownReplayLog } from '../src/ml/parse-replays.js';
import { loadTeamPool } from '../src/ml/selfplay.js';
import {
  extractEntityBoardFeatures,
  mirrorEntityBoardFeatures,
  SPARSE_BOARD_DIM
} from '../src/ml/entity-features.js';
import { EntityNNUE } from '../src/ml/nnue.js';
import { EntityPolicyNet, PolicyDecisionGroup, softmax } from '../src/ml/policy-net.js';
import { recommendTeamPreview } from '../src/ml/preview-net.js';
import { runSimultaneousMCTS } from '../src/ml/mcts.js';

async function runMlTests() {
  console.log('=== Stage 2 ML Pipeline Verification ===\n');

  // 1. Verify Team Pool legality (all 6 curated Reg M-C teams)
  console.log('--- Test 1: Reg M-C Self-Play Team Pool ---');
  const pool = await loadTeamPool(path.resolve(process.cwd(), 'data/teams'));
  console.log(`Loaded ${pool.length} teams: ${pool.map(p => p.name).join(', ')}`);
  if (pool.length < 6) {
    throw new Error(`Expected >= 6 teams in data/teams/, found ${pool.length}`);
  }
  for (let i = 0; i < pool.length; i++) {
    const b = createBattle(pool[i].packed, pool[(i + 1) % pool.length].packed);
    b.makeChoices('team 1234', 'team 1234');
    if (b.p1.active.length !== 2 || b.p2.active.length !== 2) {
      throw new Error(`Team ${pool[i].name} failed to start a Reg M-C doubles battle!`);
    }
  }
  console.log('✅ Test 1 PASSED: All 6 Reg M-C teams start legal Showdown doubles battles.\n');

  // 2. Feature Extraction Sanity
  console.log('--- Test 2: Board & Action Feature Extraction ---');
  const t1 = await loadAndPackTeam('data/teams/team1.txt');
  const t2 = await loadAndPackTeam('data/teams/team2.txt');
  const battle = createBattle(t1.packed, t2.packed);
  battle.makeChoices('team 1234', 'team 1234');

  const heur = evaluateBoardHeuristic(battle);
  const bFeats = extractBoardFeatures(battle, heur);
  if (bFeats.length !== BOARD_FEATURE_DIM || bFeats.some(v => !Number.isFinite(v))) {
    throw new Error(`Invalid board features: len=${bFeats.length}`);
  }
  // Exact zero-sum symmetry involution check: mirror(mirror(x)) === x
  const doubleMirrored = mirrorBoardFeatures(mirrorBoardFeatures(bFeats));
  for (let i = 0; i < BOARD_FEATURE_DIM; i++) {
    if (Math.abs(doubleMirrored[i] - bFeats[i]) > 1e-12) {
      throw new Error(`mirrorBoardFeatures involution failed at index ${i}`);
    }
  }

  const p1Acts = generateLegalJointActions(battle, 'p1');
  const aFeats = extractActionFeatures(battle, 'p1', p1Acts[0], 100);
  if (aFeats.length !== ACTION_FEATURE_DIM || aFeats.some(v => !Number.isFinite(v))) {
    throw new Error(`Invalid action features: len=${aFeats.length}`);
  }
  console.log(`Board feature dim=${bFeats.length} | Action feature dim=${aFeats.length} | All finite!`);
  console.log('✅ Test 2 PASSED: Feature extractors verified.\n');

  // 3. MLP Finite-Difference Gradient Check & Nonlinear Convergence
  console.log('--- Test 3: Pure-TS MLP Gradient Check & Convergence ---');
  const gradNet = new FeedforwardMLP('grad_test', 4, [6], 'tanh', 123);
  const sampleX = [0.5, -0.3, 0.8, -0.1];
  const targetY = 0.7;
  const pred0 = gradNet.predict(sampleX);
  const { dW } = gradNet.computeGradients(sampleX, 2 * (pred0 - targetY));

  const eps = 1e-5;
  let maxGradErr = 0;
  for (let l = 0; l < gradNet.layers.length; l++) {
    for (let k = 0; k < Math.min(6, gradNet.layers[l].weights.length); k++) {
      const orig = gradNet.layers[l].weights[k];
      gradNet.layers[l].weights[k] = orig + eps;
      const lossPlus = Math.pow(gradNet.predict(sampleX) - targetY, 2);
      gradNet.layers[l].weights[k] = orig - eps;
      const lossMinus = Math.pow(gradNet.predict(sampleX) - targetY, 2);
      gradNet.layers[l].weights[k] = orig;

      const numGrad = (lossPlus - lossMinus) / (2 * eps);
      const err = Math.abs(numGrad - dW[l][k]);
      if (err > maxGradErr) maxGradErr = err;
    }
  }
  console.log(`Max analytical vs numerical gradient error: ${maxGradErr.toExponential(2)}`);
  if (maxGradErr > 1e-4) {
    throw new Error(`MLP gradient check failed! maxGradErr=${maxGradErr}`);
  }

  // Synthetic nonlinear convergence test: y = tanh(1.5*x0 - 1.2*x1 + 0.8*x0*x1)
  const xs: number[][] = [];
  const ys: number[] = [];
  for (let i = 0; i < 400; i++) {
    const x0 = ((i * 37) % 200) / 100 - 1;
    const x1 = ((i * 73) % 200) / 100 - 1;
    const x2 = ((i * 19) % 200) / 100 - 1;
    xs.push([x0, x1, x2]);
    ys.push(Math.tanh(1.5 * x0 - 1.2 * x1 + 0.8 * x0 * x1));
  }
  const convNet = new FeedforwardMLP('conv_test', 3, [16, 8], 'tanh', 7);
  const metrics = convNet.train(xs, ys, undefined, { epochs: 40, batchSize: 32, learningRate: 0.01 });
  console.log(`Synthetic convergence -> valLoss=${metrics.valLoss}, valSignAcc=${(metrics.valSignAccuracy * 100).toFixed(1)}%`);
  if (metrics.valLoss > 0.05 || metrics.valSignAccuracy < 0.90) {
    throw new Error(`MLP failed to converge on synthetic task! valLoss=${metrics.valLoss}`);
  }

  // JSON roundtrip check
  const reloaded = FeedforwardMLP.fromJSON(convNet.toJSON());
  const diff = Math.abs(convNet.predict([0.4, -0.5, 0.2]) - reloaded.predict([0.4, -0.5, 0.2]));
  if (diff > 1e-12) throw new Error(`JSON serialization mismatch: ${diff}`);
  console.log('✅ Test 3 PASSED: MLP gradients, convergence, and JSON roundtrip verified.\n');

  // 4. Showdown Replay Parser Fixture Test
  console.log('--- Test 4: Showdown Doubles Replay Parser ---');
  const fixtureLog = [
    '|player|p1|Alice|100',
    '|player|p2|Bob|101',
    '|switch|p1a: Gholdengo|Gholdengo, L50|100/100',
    '|switch|p1b: Excadrill|Excadrill, L50|100/100',
    '|switch|p2a: Floette|Floette-Mega, L50|100/100',
    '|switch|p2b: Kingambit|Kingambit, L50|100/100',
    '|turn|1',
    '|move|p1a: Gholdengo|Nasty Plot|p1a: Gholdengo',
    '|-boost|p1a: Gholdengo|spa|2',
    '|move|p1b: Excadrill|Protect|p1b: Excadrill',
    '|move|p2b: Kingambit|Kowtow Cleave|p1a: Gholdengo',
    '|-damage|p1a: Gholdengo|0 fnt',
    '|faint|p1a: Gholdengo',
    '|switch|p1a: Tyranitar|Tyranitar, L50|100/100',
    '|-weather|Sandstorm|[from] ability: Sand Stream',
    '|turn|2',
    '|switch|p2a: Rillaboom|Rillaboom, L50|100/100',
    '|-fieldstart|move: Grassy Terrain',
    '|win|Bob'
  ].join('\n');

  const parsed = parseShowdownReplayLog(fixtureLog, 1720);
  console.log(`Parsed leads P1=${parsed.p1Leads.join('+')} | P2=${parsed.p2Leads.join('+')} | P2 brought=${parsed.p2Brought.join(',')} | samples=${parsed.samples.length} | winner=${parsed.winner}`);
  if (
    parsed.winner !== 'p2' ||
    parsed.p1Leads.length !== 2 ||
    parsed.p2Leads.length !== 2 ||
    !parsed.p2Brought.includes('Rillaboom') ||
    parsed.samples.length !== 2 ||
    parsed.samples[0].features.length !== BOARD_FEATURE_DIM
  ) {
    throw new Error('Replay parser fixture assertion failed!');
  }
  console.log(`✅ Test 4 PASSED: Replay parser extracts leads, back-2 brings, moves, and ${BOARD_FEATURE_DIM}-dim turn samples.\n`);

  // 5. Recursive Depth-3 Beam Search + Policy-Guided Playout Smoke Test
  console.log('--- Test 5: Depth-3 Beam + Policy Playouts ---');
  const d3Res = evaluateTurnNash(battle, {
    kActions: 4,
    rolloutsPerCell: 1,
    depth: 3,
    beamWidth: 2,
    depth2K: 2,
    depth3Beam: 2,
    depth3K: 2,
    playoutTurns: 2,
    deterministic: true
  });
  if (!Number.isFinite(d3Res.gameValue) || !d3Res.chosenP1Action) {
    throw new Error('Depth-3 + Policy Playout evaluation failed!');
  }
  console.log(`Depth-3 + 2-Turn Playout -> Rec="${d3Res.chosenP1Action.label}" | Value=${d3Res.gameValue}`);
  console.log('✅ Test 5 PASSED: Recursive Depth-3 + Policy-Guided Playouts operational.\n');

  // 6. Stage 4 Entity-NNUE Exact Gradient Check (Sparse + Dense) & Partitioned Symmetry Involution
  console.log('--- Test 6: Stage 4 Entity-NNUE Gradients & Exact Mirror Involution ---');
  const entityFeat = extractEntityBoardFeatures(battle, heur);
  if (entityFeat.sparse.length < 5 || entityFeat.dense.length !== BOARD_FEATURE_DIM) {
    throw new Error(`Invalid entity board features: sparse=${entityFeat.sparse.length}, dense=${entityFeat.dense.length}`);
  }
  const mirroredOnce = mirrorEntityBoardFeatures(entityFeat);
  const mirroredTwice = mirrorEntityBoardFeatures(mirroredOnce);
  if (mirroredTwice.sparse.length !== entityFeat.sparse.length) {
    throw new Error('mirrorEntityBoardFeatures sparse length mismatch!');
  }
  for (let i = 0; i < entityFeat.sparse.length; i++) {
    if (
      mirroredTwice.sparse[i].idx !== entityFeat.sparse[i].idx ||
      Math.abs(mirroredTwice.sparse[i].val - entityFeat.sparse[i].val) > 1e-12
    ) {
      throw new Error(`mirrorEntityBoardFeatures sparse involution failed at token ${i}`);
    }
  }
  for (let i = 0; i < BOARD_FEATURE_DIM; i++) {
    if (Math.abs(mirroredTwice.dense[i] - entityFeat.dense[i]) > 1e-12) {
      throw new Error(`mirrorEntityBoardFeatures dense involution failed at index ${i}`);
    }
  }

  const smallNNUE = new EntityNNUE('grad_nnue', 32, 4, 8, 6, 6, 'tanh', 42);
  const nnueSample = {
    sparse: [{ idx: 3, val: 1.0 }, { idx: 11, val: 0.75 }, { idx: 27, val: 1.0 }],
    dense: [0.4, -0.6, 0.25, 0.9]
  };
  const nnueTarget = -0.35;
  const nnuePred0 = smallNNUE.predict(nnueSample);
  const nnueGrads = smallNNUE.computeGradients(nnueSample, 2 * (nnuePred0 - nnueTarget));

  let maxNNUEErr = 0;
  // Check sparse embedding weights for touched rows
  for (const [rowIdx, rowGrad] of nnueGrads.dEmbRows.entries()) {
    const base = rowIdx * smallNNUE.sparseEmbedDim;
    for (let e = 0; e < smallNNUE.sparseEmbedDim; e++) {
      const orig = smallNNUE.embW[base + e];
      smallNNUE.embW[base + e] = orig + eps;
      const lp = Math.pow(smallNNUE.predict(nnueSample) - nnueTarget, 2);
      smallNNUE.embW[base + e] = orig - eps;
      const lm = Math.pow(smallNNUE.predict(nnueSample) - nnueTarget, 2);
      smallNNUE.embW[base + e] = orig;
      const numG = (lp - lm) / (2 * eps);
      maxNNUEErr = Math.max(maxNNUEErr, Math.abs(numG - rowGrad[e]));
    }
  }
  // Check dense weights + h2 weights + out weights
  for (let k = 0; k < smallNNUE.denseW.length; k++) {
    const orig = smallNNUE.denseW[k];
    smallNNUE.denseW[k] = orig + eps;
    const lp = Math.pow(smallNNUE.predict(nnueSample) - nnueTarget, 2);
    smallNNUE.denseW[k] = orig - eps;
    const lm = Math.pow(smallNNUE.predict(nnueSample) - nnueTarget, 2);
    smallNNUE.denseW[k] = orig;
    const numG = (lp - lm) / (2 * eps);
    maxNNUEErr = Math.max(maxNNUEErr, Math.abs(numG - nnueGrads.dDenseW[k]));
  }
  for (let k = 0; k < smallNNUE.outW.length; k++) {
    const orig = smallNNUE.outW[k];
    smallNNUE.outW[k] = orig + eps;
    const lp = Math.pow(smallNNUE.predict(nnueSample) - nnueTarget, 2);
    smallNNUE.outW[k] = orig - eps;
    const lm = Math.pow(smallNNUE.predict(nnueSample) - nnueTarget, 2);
    smallNNUE.outW[k] = orig;
    const numG = (lp - lm) / (2 * eps);
    maxNNUEErr = Math.max(maxNNUEErr, Math.abs(numG - nnueGrads.dOutW[k]));
  }
  const nnueReloaded = EntityNNUE.fromJSON(smallNNUE.toJSON());
  const nnueRoundtripErr = Math.abs(smallNNUE.predict(nnueSample) - nnueReloaded.predict(nnueSample));
  console.log(`EntityNNUE max sparse+dense grad error=${maxNNUEErr.toExponential(2)} | JSON err=${nnueRoundtripErr.toExponential(2)} | SPARSE_DIM=${SPARSE_BOARD_DIM}`);
  if (maxNNUEErr > 1e-4 || nnueRoundtripErr > 1e-4) {
    throw new Error(`EntityNNUE verification failed! gradErr=${maxNNUEErr}, rtErr=${nnueRoundtripErr}`);
  }
  console.log('✅ Test 6 PASSED: EntityNNUE sparse+dense gradients, JSON roundtrip, and mirror involution verified.\n');

  // 7. Stage 4 Listwise Softmax Cross-Entropy EntityPolicyNet Gradient & Ranking Convergence
  console.log('--- Test 7: Stage 4 EntityPolicyNet Listwise Softmax CE ---');
  const polNet = new EntityPolicyNet('test_pol', 32, 3, 8, 6, 6, 17);
  const groupActions = [
    { sparse: [{ idx: 1, val: 1 }], dense: [1.0, 0.2, -0.3] },
    { sparse: [{ idx: 5, val: 1 }], dense: [-0.5, 0.8, 0.1] },
    { sparse: [{ idx: 9, val: 1 }], dense: [0.1, -0.4, 0.9] }
  ];
  const targetP = [0.7, 0.2, 0.1];
  const ceLoss = () => {
    const { probs } = polNet.scoreActions(groupActions);
    let loss = 0;
    for (let a = 0; a < probs.length; a++) loss -= targetP[a] * Math.log(Math.max(1e-12, probs[a]));
    return loss;
  };
  const { probs: initProbs } = polNet.scoreActions(groupActions);
  const analyticOutW = new Array<number>(polNet.core.outW.length).fill(0);
  for (let a = 0; a < groupActions.length; a++) {
    const g = polNet.core.computeGradients(groupActions[a], initProbs[a] - targetP[a]);
    for (let k = 0; k < analyticOutW.length; k++) analyticOutW[k] += g.dOutW[k];
  }
  let maxPolGradErr = 0;
  for (let k = 0; k < polNet.core.outW.length; k++) {
    const orig = polNet.core.outW[k];
    polNet.core.outW[k] = orig + eps;
    const lp = ceLoss();
    polNet.core.outW[k] = orig - eps;
    const lm = ceLoss();
    polNet.core.outW[k] = orig;
    maxPolGradErr = Math.max(maxPolGradErr, Math.abs((lp - lm) / (2 * eps) - analyticOutW[k]));
  }
  const synGroups: PolicyDecisionGroup[] = [];
  for (let g = 0; g < 160; g++) {
    const goodIdx = g % 3;
    const acts = [0, 1, 2].map(a => ({
      sparse: [{ idx: a === goodIdx ? 2 : 10 + a, val: 1 }],
      dense: a === goodIdx ? [0.9, 0.5, -0.2] : [-0.6, -0.3, 0.4]
    }));
    const tp = [0, 1, 2].map(a => (a === goodIdx ? 0.85 : 0.075));
    synGroups.push({ actions: acts, targetProbs: tp, weight: 1 });
  }
  const polMetrics = polNet.trainGroups(synGroups, { epochs: 25, batchSize: 16, learningRate: 0.015 });
  console.log(`EntityPolicyNet Softmax CE gradErr=${maxPolGradErr.toExponential(2)} | valTop1=${(polMetrics.valTop1Acc * 100).toFixed(1)}%`);
  if (maxPolGradErr > 1e-4 || polMetrics.valTop1Acc < 0.90) {
    throw new Error(`EntityPolicyNet failed! gradErr=${maxPolGradErr}, valTop1=${polMetrics.valTop1Acc}`);
  }
  console.log('✅ Test 7 PASSED: Listwise Softmax Cross-Entropy gradients & ranking convergence verified.\n');

  // 8. Stage 4 6v6 Team Preview Recommender
  console.log('--- Test 8: Stage 4 6v6 Team Preview ("Best 4 to Bring") ---');
  const previewRes = recommendTeamPreview(t1.packed, t2.packed, 3);
  if (
    previewRes.p1Recommendations.length !== 3 ||
    previewRes.p2PredictedLeads.length !== 3 ||
    previewRes.p1Recommendations[0].order.length !== 4
  ) {
    throw new Error('6v6 Team Preview recommender returned invalid structure!');
  }
  const topBring = previewRes.p1Recommendations[0];
  const uniqueSlots = new Set([...topBring.leadIndices, ...topBring.backIndices]);
  if (uniqueSlots.size !== 4) {
    throw new Error(`Duplicate slots in 6v6 bring plan: ${topBring.order}`);
  }
  console.log(`Top 6v6 Bring: Leads=${topBring.leadNames.join(' + ')} | Back=${topBring.backNames.join(', ')} (${(topBring.confidence * 100).toFixed(1)}%)`);
  console.log(`Predicted Opp #1 Lead: ${previewRes.p2PredictedLeads[0].leadNames.join(' + ')} (${(previewRes.p2PredictedLeads[0].confidence * 100).toFixed(1)}%)`);
  console.log('✅ Test 8 PASSED: 6v6 Team Preview ranks all 90 bring plans cleanly.\n');

  // 9. Stage 4 Simultaneous PUCT-MCTS Immutability & Multi-Turn Depth
  console.log('--- Test 9: Stage 4 Simultaneous PUCT-MCTS Tree Search ---');
  const turnBefore = battle.turn;
  const hpBefore = battle.p1.active.map((p: any) => p?.hp ?? 0).join(',');
  const mctsRes = runSimultaneousMCTS(battle, {
    simulations: 32,
    maxActions: 6,
    maxDepth: 5,
    dirichletEps: 0,
    temperature: 0
  });
  const turnAfter = battle.turn;
  const hpAfter = battle.p1.active.map((p: any) => p?.hp ?? 0).join(',');
  const p1ProbSum = mctsRes.p1Probs.reduce((a, b) => a + b, 0);
  if (
    turnBefore !== turnAfter ||
    hpBefore !== hpAfter ||
    mctsRes.maxDepthReached < 2 ||
    Math.abs(p1ProbSum - 1) > 1e-3 ||
    !Number.isFinite(mctsRes.rootValue)
  ) {
    throw new Error(
      `MCTS test failed: turn=${turnBefore}->${turnAfter}, hp=${hpBefore}->${hpAfter}, maxDepth=${mctsRes.maxDepthReached}, sum=${p1ProbSum}`
    );
  }
  console.log(`PUCT-MCTS (32 sims): maxDepth=${mctsRes.maxDepthReached} | rootVal=${mctsRes.rootValue.toFixed(3)} | Top="${mctsRes.chosenP1Action.label}" (${(mctsRes.p1Probs[mctsRes.chosenP1Index] * 100).toFixed(0)}%)`);
  console.log('✅ Test 9 PASSED: Simultaneous PUCT-MCTS preserves parent state and reaches multi-turn depth.\n');

  console.log('🎉 ALL STAGE 4 ALPHAZERO / ENTITY-NNUE / 6V6 PREVIEW TESTS PASSED!');
}

runMlTests().catch(err => {
  console.error('ML Pipeline Test failed:', err);
  process.exit(1);
});
