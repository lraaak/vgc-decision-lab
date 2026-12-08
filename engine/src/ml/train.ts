import fs from 'fs';
import path from 'path';
import { FeedforwardMLP } from './mlp.js';
import { BOARD_FEATURE_DIM, ACTION_FEATURE_DIM, mirrorBoardFeatures } from './features.js';

interface JsonlSample {
  features: number[];
  target: number;
  weight?: number;
}

function loadJsonl(filePath: string, expectedDim: number): JsonlSample[] {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, 'utf-8').split('\n').filter(Boolean);
  const out: JsonlSample[] = [];
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (Array.isArray(obj.features) && obj.features.length === expectedDim && Number.isFinite(obj.target)) {
        out.push({
          features: obj.features,
          target: obj.target,
          weight: Number.isFinite(obj.weight) ? obj.weight : 1.0
        });
      }
    } catch {
      // skip malformed line
    }
  }
  return out;
}

/**
 * Grid-searches optimal residualWeight (alpha) on held-out full-feature self-play turns
 * using exact antisymmetric inference: V = clamp(heuristic + alpha * clamp(0.5*(f(x)-f(m(x))), -0.4, 0.4)).
 */
function calibrateResidualWeight(
  valueNet: FeedforwardMLP,
  selfplayRows: JsonlSample[]
): { bestAlpha: number; heurValLoss: number; bestValLoss: number } {
  if (selfplayRows.length < 40) {
    return { bestAlpha: 0.25, heurValLoss: 0, bestValLoss: 0 };
  }

  // Use the last 15% of self-play turns as calibration validation slice
  const startIdx = Math.floor(selfplayRows.length * 0.85);
  const slice = selfplayRows.slice(startIdx);

  const huberLoss = (err: number) => {
    const a = Math.abs(err);
    return a <= 0.5 ? 0.5 * err * err : 0.5 * (a - 0.25);
  };

  // Precompute antisymmetric predictions once
  const preds = slice.map(r => {
    const raw = 0.5 * (valueNet.predict(r.features) - valueNet.predict(mirrorBoardFeatures(r.features)));
    return Math.max(-0.40, Math.min(0.40, raw));
  });

  let heurLossSum = 0;
  for (const r of slice) {
    const h = r.features[35] ?? 0;
    heurLossSum += huberLoss(h - r.target);
  }
  const heurValLoss = heurLossSum / slice.length;

  const candidates = [0.12, 0.16, 0.20, 0.24, 0.28, 0.34, 0.42, 0.50, 0.60, 0.68];
  let bestAlpha = 0.25;
  let bestLoss = Infinity;

  for (const alpha of candidates) {
    let lossSum = 0;
    for (let i = 0; i < slice.length; i++) {
      const h = slice[i].features[35] ?? 0;
      const pred = Math.max(-0.95, Math.min(0.95, h + alpha * preds[i]));
      lossSum += huberLoss(pred - slice[i].target);
    }
    const avg = lossSum / slice.length;
    if (avg < bestLoss) {
      bestLoss = avg;
      bestAlpha = alpha;
    }
  }

  return {
    bestAlpha,
    heurValLoss: Number(heurValLoss.toFixed(5)),
    bestValLoss: Number(bestLoss.toFixed(5))
  };
}

async function main() {
  const args = process.argv.slice(2);
  let epochs = 45;
  let explicitReplayWeight: number | null = null;
  let selfplayWeight = 0.75;
  let lr = 0.0025;
  let customValueOut = '';
  let customPolicyOut = '';
  let warmStartValuePath = '';
  let warmStartPolicyPath = '';
  let forceFresh = false;
  let seed = 42;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--epochs' && args[i + 1]) epochs = parseInt(args[++i], 10) || 45;
    else if (args[i] === '--replayWeight' && args[i + 1]) explicitReplayWeight = parseFloat(args[++i]);
    else if (args[i] === '--selfplayWeight' && args[i + 1]) selfplayWeight = parseFloat(args[++i]) || 0.75;
    else if (args[i] === '--lr' && args[i + 1]) lr = parseFloat(args[++i]) || 0.0025;
    else if (args[i] === '--valueOut' && args[i + 1]) customValueOut = path.resolve(args[++i]);
    else if (args[i] === '--policyOut' && args[i + 1]) customPolicyOut = path.resolve(args[++i]);
    else if (args[i] === '--warmStartValue' && args[i + 1]) warmStartValuePath = path.resolve(args[++i]);
    else if (args[i] === '--warmStartPolicy' && args[i + 1]) warmStartPolicyPath = path.resolve(args[++i]);
    else if (args[i] === '--fresh') forceFresh = true;
    else if (args[i] === '--seed' && args[i + 1]) seed = parseInt(args[++i], 10) || 42;
  }

  const datasetsDir = path.resolve(process.cwd(), 'data/datasets');
  const modelsDir = path.resolve(process.cwd(), 'data/models');
  if (!fs.existsSync(modelsDir)) fs.mkdirSync(modelsDir, { recursive: true });

  console.log('=== VGC Decision Lab — Pure-TypeScript Neural Trainer ===\n');

  // 1. Train Value Network (48 -> 96 -> 48 -> 1 tanh)
  const allReplayRows = loadJsonl(path.join(datasetsDir, 'replays_turns.jsonl'), BOARD_FEATURE_DIM);
  const selfplayRows = loadJsonl(path.join(datasetsDir, 'selfplay_turns.jsonl'), BOARD_FEATURE_DIM);

  // Smart full-feature mode: once >=2,500 full-feature Depth-2 self-play turns exist,
  // drop closed-log replay rows from Value training (replays have 14 zero-padded hidden-spread features
  // and stay dedicated to meta_priors.json + 1800+ Elo Meta Team extraction!)
  const replayWeight = explicitReplayWeight !== null
    ? explicitReplayWeight
    : (selfplayRows.length >= 2500 ? 0.0 : 0.25);

  const replayRows = replayWeight > 0 ? allReplayRows : [];
  console.log(
    `Loaded Value samples: ${replayRows.length} replay turns (weight=${replayWeight}) + ` +
    `${selfplayRows.length} full-feature self-play turns`
  );

  if (replayRows.length + selfplayRows.length >= 20) {
    const xs: number[][] = [];
    const ys: number[] = [];
    const ws: number[] = [];

    const rScale = replayRows.length > 0 && selfplayRows.length > 0
      ? replayWeight * ((replayRows.length + selfplayRows.length) / (2 * replayRows.length))
      : 1.0;
    const sScale = replayRows.length > 0 && selfplayRows.length > 0
      ? selfplayWeight * ((replayRows.length + selfplayRows.length) / (2 * selfplayRows.length))
      : 1.0;

    for (const r of replayRows) {
      const heurAnchor = r.features[35] ?? 0;
      const resTarget = Math.max(-1, Math.min(1, r.target - heurAnchor));
      const w = (r.weight ?? 1.0) * rScale;
      xs.push(r.features);
      ys.push(resTarget);
      ws.push(w);
      xs.push(mirrorBoardFeatures(r.features));
      ys.push(-resTarget);
      ws.push(w);
    }
    for (const r of selfplayRows) {
      const heurAnchor = r.features[35] ?? 0;
      const resTarget = Math.max(-1, Math.min(1, r.target - heurAnchor));
      const w = (r.weight ?? 1.0) * sScale;
      xs.push(r.features);
      ys.push(resTarget);
      ws.push(w);
      xs.push(mirrorBoardFeatures(r.features));
      ys.push(-resTarget);
      ws.push(w);
    }

    // Attempt Champion warm-start if compatible architecture & requested (unless --fresh)
    let valueNet: FeedforwardMLP | null = null;
    let isWarmStart = false;
    if (!forceFresh && warmStartValuePath) {
      const loaded = FeedforwardMLP.loadFromFile(warmStartValuePath);
      if (loaded && loaded.inputDim === BOARD_FEATURE_DIM && loaded.layers.length === 3 && loaded.layers[0].outDim === 96) {
        valueNet = loaded;
        isWarmStart = true;
      }
    }

    if (!valueNet) {
      valueNet = new FeedforwardMLP('vgc_value_net_regmc', BOARD_FEATURE_DIM, [96, 48], 'tanh', seed);
    }

    const effectiveLr = isWarmStart ? Math.min(lr, 0.0003) : lr;
    const effectiveEpochs = isWarmStart ? Math.min(epochs, 28) : epochs;

    console.log(
      `\nTraining Symmetrized Residual Value Network (${BOARD_FEATURE_DIM} -> 96 -> 48 -> 1 tanh) ` +
      `on ${xs.length} samples (2x mirrored, ${isWarmStart ? 'WARM-START' : 'fresh'}, lr=${effectiveLr})...`
    );

    let valMetrics = valueNet.train(xs, ys, ws, {
      epochs: effectiveEpochs,
      batchSize: 64,
      learningRate: effectiveLr,
      l2Reg: 2e-3,
      valSplit: 0.15,
      patience: 9,
      loss: 'huber',
      seed,
      warmStart: isWarmStart,
      verbose: true
    });

    // If warm-start froze at bestEpoch=0 (no improvement over initial snapshot), retrain fresh with new seed
    if (isWarmStart && valMetrics.bestEpoch === 0) {
      console.log('   ⚠️  Warm-start stalled at epoch 0 — automatically retraining fresh with full Cosine LR...');
      isWarmStart = false;
      valueNet = new FeedforwardMLP('vgc_value_net_regmc', BOARD_FEATURE_DIM, [96, 48], 'tanh', seed + 17);
      valMetrics = valueNet.train(xs, ys, ws, {
        epochs,
        batchSize: 64,
        learningRate: lr,
        l2Reg: 2e-3,
        valSplit: 0.15,
        patience: 9,
        loss: 'huber',
        seed: seed + 17,
        warmStart: false,
        verbose: true
      });
    }

    // Auto-calibrate optimal residualWeight on held-out self-play validation split
    const cal = calibrateResidualWeight(valueNet, selfplayRows);
    console.log(
      `   Auto-calibrated residualWeight = ${cal.bestAlpha} ` +
      `(Heuristic Huber=${cal.heurValLoss} -> Blended Huber=${cal.bestValLoss})`
    );

    valueNet.metadata = {
      trainedAt: new Date().toISOString(),
      residualMode: true,
      symmetrized: true,
      warmStarted: isWarmStart,
      featureDim: BOARD_FEATURE_DIM,
      calibratedResidualWeight: cal.bestAlpha,
      replaySamples: replayRows.length,
      selfplaySamples: selfplayRows.length,
      metrics: valMetrics
    };

    const valueOut = customValueOut || path.join(modelsDir, 'value_model.json');
    valueNet.saveToFile(valueOut);
    console.log(
      `✅ Saved Value Model -> ${valueOut}\n` +
      `   Best Epoch: ${valMetrics.bestEpoch} | Val Loss: ${valMetrics.valLoss} | Val Sign Acc: ${(valMetrics.valSignAccuracy * 100).toFixed(1)}%`
    );
  } else {
    console.log('⚠️  Not enough value samples yet (<20). Run `npm run ml:selfplay` first.');
  }

  // 2. Train Policy Prior Network (18 -> 48 -> 24 -> 1 linear)
  const policyRows = loadJsonl(path.join(datasetsDir, 'selfplay_policy.jsonl'), ACTION_FEATURE_DIM);
  console.log(`\nLoaded Policy samples: ${policyRows.length} action rows`);

  if (policyRows.length >= 40) {
    const pxs = policyRows.map(r => r.features);
    const pys = policyRows.map(r => r.target);
    const pws = policyRows.map(r => r.weight ?? 1.0);

    let policyNet: FeedforwardMLP | null = null;
    let isPolWarm = false;
    if (!forceFresh && warmStartPolicyPath) {
      const loaded = FeedforwardMLP.loadFromFile(warmStartPolicyPath);
      if (loaded && loaded.inputDim === ACTION_FEATURE_DIM && loaded.layers.length === 3 && loaded.layers[0].outDim === 48) {
        policyNet = loaded;
        isPolWarm = true;
      }
    }
    if (!policyNet) {
      policyNet = new FeedforwardMLP('vgc_policy_net_regmc', ACTION_FEATURE_DIM, [48, 24], 'linear', seed + 57);
    }

    const polLr = isPolWarm ? Math.min(lr, 0.0003) : lr;
    console.log(
      `Training Policy Prior Network (18 -> 48 -> 24 -> 1 linear) on ${pxs.length} samples ` +
      `(${isPolWarm ? 'WARM-START' : 'fresh'}, lr=${polLr})...`
    );
    let polMetrics = policyNet.train(pxs, pys, pws, {
      epochs: isPolWarm ? Math.min(epochs, 22) : Math.min(epochs, 35),
      batchSize: 128,
      learningRate: polLr,
      l2Reg: 3e-4,
      valSplit: 0.15,
      patience: 7,
      loss: 'mse',
      seed: seed + 57,
      warmStart: isPolWarm,
      verbose: true
    });

    if (isPolWarm && polMetrics.bestEpoch === 0) {
      console.log('   ⚠️  Policy warm-start stalled at epoch 0 — retraining fresh...');
      isPolWarm = false;
      policyNet = new FeedforwardMLP('vgc_policy_net_regmc', ACTION_FEATURE_DIM, [48, 24], 'linear', seed + 91);
      polMetrics = policyNet.train(pxs, pys, pws, {
        epochs: Math.min(epochs, 35),
        batchSize: 128,
        learningRate: lr,
        l2Reg: 3e-4,
        valSplit: 0.15,
        patience: 7,
        loss: 'mse',
        seed: seed + 91,
        warmStart: false,
        verbose: true
      });
    }

    policyNet.metadata = {
      trainedAt: new Date().toISOString(),
      warmStarted: isPolWarm,
      samples: policyRows.length,
      metrics: polMetrics
    };

    const policyOut = customPolicyOut || path.join(modelsDir, 'policy_model.json');
    policyNet.saveToFile(policyOut);
    console.log(
      `✅ Saved Policy Model -> ${policyOut}\n` +
      `   Best Epoch: ${polMetrics.bestEpoch} | Val Loss: ${polMetrics.valLoss}`
    );
  } else {
    console.log('⚠️  Not enough policy samples yet (<40). Run `npm run ml:selfplay` first.');
  }

  console.log('\n🎉 Training complete! Next step: run `npm run ml:arena` to benchmark Learned Bot vs Heuristic Baseline.');
}

if (process.argv[1] && /^train\.(ts|js)$/.test(path.basename(process.argv[1]))) {
  main().catch(err => {
    console.error('Trainer failed:', err);
    process.exit(1);
  });
}
