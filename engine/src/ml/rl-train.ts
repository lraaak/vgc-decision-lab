import fs from 'fs';
import path from 'path';
import { EntityNNUE } from './nnue.js';
import { EntityPolicyNet, PolicyDecisionGroup } from './policy-net.js';
import {
  EntityBoardInput,
  SPARSE_BOARD_DIM,
  SPARSE_ACTION_DIM,
  BOARD_FEATURE_DIM,
  ACTION_FEATURE_DIM,
  mirrorEntityBoardFeatures
} from './entity-features.js';
import {
  PREVIEW_SPARSE_DIM,
  PREVIEW_DENSE_DIM,
  enumerateBringPlans
} from './preview-net.js';
import { ReplayPreviewSample } from './parse-replays.js';
import { RLPreviewOutcomeSample } from './rl-selfplay.js';

function loadJsonlObjects<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, 'utf-8').split('\n').filter(Boolean);
  const out: T[] = [];
  for (const l of lines) {
    try {
      out.push(JSON.parse(l) as T);
    } catch {}
  }
  return out;
}

function cleanId(s?: string): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Builds Listwise Softmax Cross-Entropy training groups for the 6v6 Team Preview Net
 * from BOTH scraped 1600-1892 Elo Showdown replays (winner imitation) AND RL self-play outcomes.
 */
export function buildPreviewTrainingGroups(
  replayPreviews: ReplayPreviewSample[],
  rlPreviews: RLPreviewOutcomeSample[],
  maxGroups = 4000
): PolicyDecisionGroup[] {
  const groups: PolicyDecisionGroup[] = [];

  // 1. Scraped Showdown High-Elo Replays (train on winning players' exact 2-lead + back-2 choices!)
  for (const r of replayPreviews) {
    const sides: Array<{ my6: string[]; opp6: string[]; leads: string[]; brought: string[]; won: boolean }> = [
      { my6: r.p1Roster, opp6: r.p2Roster, leads: r.p1Leads, brought: r.p1Brought, won: r.winner === 'p1' },
      { my6: r.p2Roster, opp6: r.p1Roster, leads: r.p2Leads, brought: r.p2Brought, won: r.winner === 'p2' }
    ];

    for (const s of sides) {
      if (!s.won && r.rating < 1700) continue; // Focus imitation on winners & 1700+ players
      const plans = enumerateBringPlans(s.my6, s.opp6);
      if (plans.length < 4) continue;

      const leadSet = new Set(s.leads.map(cleanId));
      const broughtSet = new Set(s.brought.map(cleanId));

      // Score overlap of each enumerated plan with the player's actual leads & brought mons
      const matchScores = plans.map(p => {
        let sc = 0;
        if (leadSet.has(cleanId(p.leadNames[0]))) sc += 2.0;
        if (leadSet.has(cleanId(p.leadNames[1]))) sc += 2.0;
        if (broughtSet.has(cleanId(p.backNames[0]))) sc += 1.0;
        if (broughtSet.has(cleanId(p.backNames[1]))) sc += 1.0;
        return sc;
      });
      const bestMatch = Math.max(...matchScores);
      if (bestMatch < 4.0) continue; // Must match both leads

      const targetProbs: number[] = matchScores.map(sc => (sc >= bestMatch - 0.01 ? 1.0 : 0.0));
      const pSum = targetProbs.reduce((a, b) => a + b, 0) || 1;
      for (let i = 0; i < targetProbs.length; i++) targetProbs[i] /= pSum;

      groups.push({
        actions: plans.map(p => p.features),
        targetProbs,
        weight: (r.weight || 1.0) * (s.won ? 1.2 : 0.6)
      });
    }
  }

  // 2. RL Self-Play 6v6 Win Outcomes (reinforce brings that actually won!)
  const recentRL = rlPreviews.slice(-Math.max(0, maxGroups - groups.length));
  for (const r of recentRL) {
    if (!r.won) continue; // Positive win reinforcement (REINFORCE / winner imitation)
    const plans = enumerateBringPlans(r.myPacked, r.oppPacked);
    if (plans.length < 4) continue;
    const matchIdx = plans.findIndex(p => p.order === r.bringOrder);
    if (matchIdx < 0) continue;

    // Soft target: 80% on winning bring + 20% distributed over same-lead-pair variants
    const winLeads = new Set(plans[matchIdx].leadNames);
    const targetProbs: number[] = plans.map((p, idx) => {
      if (idx === matchIdx) return 0.85;
      if (winLeads.has(p.leadNames[0]) && winLeads.has(p.leadNames[1])) return 0.05;
      return 0;
    });
    const sum = targetProbs.reduce((a, b) => a + b, 0) || 1;
    for (let i = 0; i < targetProbs.length; i++) targetProbs[i] /= sum;

    groups.push({
      actions: plans.map(p => p.features),
      targetProbs,
      weight: (r.weight || 1.0) * 0.9
    });
  }

  return groups;
}

export async function runStage4Training(opts: {
  epochs?: number;
  lr?: number;
  seed?: number;
  forceFresh?: boolean;
  heuristicWeight?: number;
  includeReplayValue?: boolean;
  valueOut?: string;
  policyOut?: string;
  previewOut?: string;
  warmStartValue?: string;
  warmStartPolicy?: string;
  warmStartPreview?: string;
}): Promise<{
  valueTrained: boolean;
  policyTrained: boolean;
  previewTrained: boolean;
}> {
  const epochs = opts.epochs ?? 35;
  const lr = opts.lr ?? 0.0022;
  const seed = opts.seed ?? 42;
  const forceFresh = !!opts.forceFresh;
  const heuristicWeight = opts.heuristicWeight ?? 0.30;

  const datasetsDir = path.resolve(process.cwd(), 'data/datasets');
  const modelsDir = path.resolve(process.cwd(), 'data/models');
  if (!fs.existsSync(modelsDir)) fs.mkdirSync(modelsDir, { recursive: true });

  const valueOut = opts.valueOut || path.join(modelsDir, 'nnue_value.json');
  const policyOut = opts.policyOut || path.join(modelsDir, 'nnue_policy.json');
  const previewOut = opts.previewOut || path.join(modelsDir, 'nnue_preview.json');

  let valueTrained = false;
  let policyTrained = false;
  let previewTrained = false;

  console.log('=== Stage 4 — Entity-NNUE Value, Policy & 6v6 Team Preview Trainer ===\n');

  // ------------------------------------------------------------------
  // 1. Train Unleashed Sparse Entity-NNUE Value Network
  // ------------------------------------------------------------------
  const rlValRows = loadJsonlObjects<{ entity: EntityBoardInput; target: number; weight?: number }>(
    path.join(datasetsDir, 'rl_value.jsonl')
  ).filter(r => r.entity?.dense?.length === BOARD_FEATURE_DIM);

  // Always anchor training with real 1850-Elo Showdown replays to prevent self-play distribution drift
  const replayValRows = loadJsonlObjects<{ entity: EntityBoardInput; target: number; weight?: number }>(
    path.join(datasetsDir, 'replays_entity_turns.jsonl')
  ).filter(r => r.entity?.dense?.length === BOARD_FEATURE_DIM);

  console.log(`Value Data: ${rlValRows.length} PUCT-MCTS entity turns + ${replayValRows.length} Showdown replay entity turns`);

  if (rlValRows.length + replayValRows.length >= 20) {
    const inputs: EntityBoardInput[] = [];
    const targets: number[] = [];
    const weights: number[] = [];

    // Keep real 1850-Elo Showdown replays strongly anchored (0.55 weight) alongside MCTS turns
    const rWeight = rlValRows.length > 0 ? 0.55 : 1.0;
    for (const r of replayValRows) {
      const w = (r.weight ?? 1.0) * rWeight;
      inputs.push(r.entity);
      targets.push(r.target);
      weights.push(w);
      // Exact 2x zero-sum P1 <-> P2 symmetry augmentation
      inputs.push(mirrorEntityBoardFeatures(r.entity));
      targets.push(-r.target);
      weights.push(w);
    }
    for (const r of rlValRows) {
      const w = r.weight ?? 1.0;
      inputs.push(r.entity);
      targets.push(r.target);
      weights.push(w);
      inputs.push(mirrorEntityBoardFeatures(r.entity));
      targets.push(-r.target);
      weights.push(w);
    }

    let nnueVal: EntityNNUE | null = null;
    let isWarm = false;
    if (!forceFresh && opts.warmStartValue) {
      const loaded = EntityNNUE.loadFromFile(opts.warmStartValue);
      if (loaded && loaded.denseDim === BOARD_FEATURE_DIM && loaded.sparseDim === SPARSE_BOARD_DIM) {
        nnueVal = loaded;
        isWarm = true;
      }
    }
    if (!nnueVal) {
      nnueVal = new EntityNNUE('vgc_entity_nnue_regmc', SPARSE_BOARD_DIM, BOARD_FEATURE_DIM, 128, 64, 64, 'tanh', seed);
    }

    const valLr = isWarm ? Math.min(lr, 0.00035) : lr;
    console.log(
      `\nTraining Unleashed Entity-NNUE Value (2048 sparse->128 + 48 dense->64 -> 64 -> 1 tanh) ` +
      `on ${inputs.length} samples (2x mirrored, ${isWarm ? 'WARM-START' : 'fresh'}, heurWeight=${heuristicWeight})...`
    );

    let metrics = nnueVal.train(inputs, targets, weights, {
      epochs: isWarm ? Math.min(epochs, 24) : epochs,
      batchSize: 64,
      learningRate: valLr,
      weightDecay: 1.5e-3,
      patience: 8,
      loss: 'huber',
      seed,
      warmStart: isWarm,
      verbose: true
    });

    if (isWarm && metrics.bestEpoch === 0) {
      console.log('   ⚠️  NNUE Value warm-start stalled at epoch 0 — retraining fresh with new seed...');
      isWarm = false;
      nnueVal = new EntityNNUE('vgc_entity_nnue_regmc', SPARSE_BOARD_DIM, BOARD_FEATURE_DIM, 128, 64, 64, 'tanh', seed + 17);
      metrics = nnueVal.train(inputs, targets, weights, {
        epochs,
        batchSize: 64,
        learningRate: lr,
        weightDecay: 1.5e-3,
        patience: 8,
        loss: 'huber',
        seed: seed + 17,
        warmStart: false,
        verbose: true
      });
    }

    nnueVal.metadata = {
      trainedAt: new Date().toISOString(),
      engineType: 'Entity-NNUE',
      symmetrized: true,
      warmStarted: isWarm,
      heuristicWeight,
      replaySamples: replayValRows.length,
      selfplaySamples: rlValRows.length,
      metrics
    };

    nnueVal.saveToFile(valueOut);
    valueTrained = true;
    console.log(
      `✅ Saved Entity-NNUE Value -> ${valueOut}\n` +
      `   Best Epoch: ${metrics.bestEpoch} | Val Huber: ${metrics.valLoss} | Val Sign Acc: ${(metrics.valSignAccuracy * 100).toFixed(1)}%`
    );
  }

  // ------------------------------------------------------------------
  // 2. Train Listwise Softmax Cross-Entropy Entity Policy Network
  // ------------------------------------------------------------------
  const polGroups = loadJsonlObjects<PolicyDecisionGroup>(path.join(datasetsDir, 'rl_policy.jsonl'));
  console.log(`\nPolicy Data: ${polGroups.length} PUCT-MCTS decision groups`);

  if (polGroups.length >= 16) {
    let polNet: EntityPolicyNet | null = null;
    let isPolWarm = false;
    if (!forceFresh && opts.warmStartPolicy) {
      const loaded = EntityPolicyNet.loadFromFile(opts.warmStartPolicy);
      if (loaded && loaded.core.denseDim === ACTION_FEATURE_DIM && loaded.core.sparseDim === SPARSE_ACTION_DIM) {
        polNet = loaded;
        isPolWarm = true;
      }
    }
    if (!polNet) {
      polNet = new EntityPolicyNet('vgc_entity_policy_regmc', SPARSE_ACTION_DIM, ACTION_FEATURE_DIM, 64, 32, 32, seed + 53);
    }

    const polLr = isPolWarm ? Math.min(lr, 0.00035) : lr;
    console.log(
      `Training Listwise Softmax Entity Policy Net on ${polGroups.length} groups (${isPolWarm ? 'WARM-START' : 'fresh'})...`
    );
    let polMetrics = polNet.trainGroups(polGroups, {
      epochs: isPolWarm ? Math.min(epochs, 20) : Math.min(epochs, 30),
      batchSize: 32,
      learningRate: polLr,
      weightDecay: 1e-3,
      patience: 7,
      seed: seed + 53,
      warmStart: isPolWarm,
      verbose: true
    });

    if (isPolWarm && polMetrics.bestEpoch === 0) {
      console.log('   ⚠️  Policy warm-start stalled at epoch 0 — retraining fresh...');
      isPolWarm = false;
      polNet = new EntityPolicyNet('vgc_entity_policy_regmc', SPARSE_ACTION_DIM, ACTION_FEATURE_DIM, 64, 32, 32, seed + 89);
      polMetrics = polNet.trainGroups(polGroups, {
        epochs: Math.min(epochs, 30),
        batchSize: 32,
        learningRate: lr,
        weightDecay: 1e-3,
        patience: 7,
        seed: seed + 89,
        warmStart: false,
        verbose: true
      });
    }

    polNet.metadata = {
      trainedAt: new Date().toISOString(),
      groups: polGroups.length,
      warmStarted: isPolWarm,
      metrics: polMetrics
    };
    polNet.saveToFile(policyOut);
    policyTrained = true;
    console.log(
      `✅ Saved Entity Policy Net -> ${policyOut}\n` +
      `   Best Epoch: ${polMetrics.bestEpoch} | Val CE: ${polMetrics.valLoss} | Top-1: ${(polMetrics.valTop1Acc * 100).toFixed(1)}% | Top-3: ${(polMetrics.valTop3Acc * 100).toFixed(1)}%`
    );
  }

  // ------------------------------------------------------------------
  // 3. Train Neural 6v6 Team Preview Model (Replays + RL Outcomes)
  // ------------------------------------------------------------------
  const replayPreviews = loadJsonlObjects<ReplayPreviewSample>(path.join(datasetsDir, 'replays_preview.jsonl'));
  const rlPreviews = loadJsonlObjects<RLPreviewOutcomeSample>(path.join(datasetsDir, 'rl_preview.jsonl'));
  const previewGroups = buildPreviewTrainingGroups(replayPreviews, rlPreviews);
  console.log(`\n6v6 Team Preview Data: ${replayPreviews.length} replays + ${rlPreviews.length} RL outcomes -> ${previewGroups.length} training groups`);

  if (previewGroups.length >= 16) {
    let prevNet: EntityPolicyNet | null = null;
    let isPrevWarm = false;
    if (!forceFresh && opts.warmStartPreview) {
      const loaded = EntityPolicyNet.loadFromFile(opts.warmStartPreview);
      if (loaded && loaded.core.denseDim === PREVIEW_DENSE_DIM && loaded.core.sparseDim === PREVIEW_SPARSE_DIM) {
        prevNet = loaded;
        isPrevWarm = true;
      }
    }
    if (!prevNet) {
      prevNet = new EntityPolicyNet('vgc_entity_preview_regmc', PREVIEW_SPARSE_DIM, PREVIEW_DENSE_DIM, 64, 32, 32, seed + 131);
    }

    const prevLr = isPrevWarm ? Math.min(lr, 0.00035) : lr;
    console.log(
      `Training Neural 6v6 Team Preview Net on ${previewGroups.length} 6v6 matchups (${isPrevWarm ? 'WARM-START' : 'fresh'})...`
    );
    let prevMetrics = prevNet.trainGroups(previewGroups, {
      epochs: isPrevWarm ? 18 : 28,
      batchSize: 24,
      learningRate: prevLr,
      weightDecay: 1.5e-3,
      patience: 6,
      seed: seed + 131,
      warmStart: isPrevWarm,
      verbose: true
    });

    if (isPrevWarm && prevMetrics.bestEpoch === 0) {
      console.log('   ⚠️  Team Preview warm-start stalled at epoch 0 — retraining fresh...');
      isPrevWarm = false;
      prevNet = new EntityPolicyNet('vgc_entity_preview_regmc', PREVIEW_SPARSE_DIM, PREVIEW_DENSE_DIM, 64, 32, 32, seed + 173);
      prevMetrics = prevNet.trainGroups(previewGroups, {
        epochs: 28,
        batchSize: 24,
        learningRate: lr,
        weightDecay: 1.5e-3,
        patience: 6,
        seed: seed + 173,
        warmStart: false,
        verbose: true
      });
    }

    prevNet.metadata = {
      trainedAt: new Date().toISOString(),
      replayPreviews: replayPreviews.length,
      rlPreviews: rlPreviews.length,
      groups: previewGroups.length,
      warmStarted: isPrevWarm,
      metrics: prevMetrics
    };
    prevNet.saveToFile(previewOut);
    previewTrained = true;
    console.log(
      `✅ Saved 6v6 Team Preview Net -> ${previewOut}\n` +
      `   Best Epoch: ${prevMetrics.bestEpoch} | Val CE: ${prevMetrics.valLoss} | Top-1: ${(prevMetrics.valTop1Acc * 100).toFixed(1)}% | Top-3: ${(prevMetrics.valTop3Acc * 100).toFixed(1)}%`
    );
  }

  return { valueTrained, policyTrained, previewTrained };
}

async function main() {
  const args = process.argv.slice(2);
  const opts: Parameters<typeof runStage4Training>[0] = {};

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--epochs' && args[i + 1]) opts.epochs = parseInt(args[++i], 10);
    else if (args[i] === '--lr' && args[i + 1]) opts.lr = parseFloat(args[++i]);
    else if (args[i] === '--seed' && args[i + 1]) opts.seed = parseInt(args[++i], 10);
    else if (args[i] === '--heuristicWeight' && args[i + 1]) opts.heuristicWeight = parseFloat(args[++i]);
    else if (args[i] === '--fresh') opts.forceFresh = true;
    else if (args[i] === '--includeReplayValue') opts.includeReplayValue = true;
    else if (args[i] === '--valueOut' && args[i + 1]) opts.valueOut = path.resolve(args[++i]);
    else if (args[i] === '--policyOut' && args[i + 1]) opts.policyOut = path.resolve(args[++i]);
    else if (args[i] === '--previewOut' && args[i + 1]) opts.previewOut = path.resolve(args[++i]);
    else if (args[i] === '--warmStartValue' && args[i + 1]) opts.warmStartValue = path.resolve(args[++i]);
    else if (args[i] === '--warmStartPolicy' && args[i + 1]) opts.warmStartPolicy = path.resolve(args[++i]);
    else if (args[i] === '--warmStartPreview' && args[i + 1]) opts.warmStartPreview = path.resolve(args[++i]);
  }

  await runStage4Training(opts);
  console.log('\n🎉 Stage 4 training complete!');
}

if (process.argv[1] && process.argv[1].includes('rl-train')) {
  main().catch(err => {
    console.error('Stage 4 Trainer failed:', err);
    process.exit(1);
  });
}
