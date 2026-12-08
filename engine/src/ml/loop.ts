import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawnSync } from 'child_process';
import { FeedforwardMLP } from './mlp.js';
import { BOARD_FEATURE_DIM } from './features.js';
import { runArenaMatchup } from './arena.js';

interface LoopHistoryEntry {
  iteration: number;
  timestamp: string;
  gamesGenerated: number;
  depth: number;
  playouts: number;
  vsChampionWinRate: number;
  vsChampionElo: number;
  promoted: boolean;
  vsHeuristicWinRate?: number;
  vsHeuristicElo?: number;
}

function runSubScript(scriptRelPath: string, extraArgs: string[]): void {
  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const scriptAbs = path.resolve(process.cwd(), scriptRelPath);
  const res = spawnSync(tsxBin, [scriptAbs, ...extraArgs], {
    cwd: process.cwd(),
    stdio: 'inherit'
  });
  if (res.status !== 0) {
    throw new Error(`Step failed: ${scriptRelPath} ${extraArgs.join(' ')} (exit ${res.status})`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  let iterations = 5;
  let gamesPerIter = 160;
  let workers = Math.max(1, Math.min(8, os.cpus().length - 2));
  let depth = 2; // Depth-2 distillation by default!
  let playouts = 1; // +1 Policy-Guided Playout turn!
  let epochs = 50;
  let arenaGames = 30;
  let promoteThreshold = 0.53;
  let maxBuffer = 25000;
  let metaOnly = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--iterations' && args[i + 1]) iterations = parseInt(args[++i], 10) || 5;
    else if (args[i] === '--games' && args[i + 1]) gamesPerIter = parseInt(args[++i], 10) || 160;
    else if (args[i] === '--workers' && args[i + 1]) workers = parseInt(args[++i], 10) || 6;
    else if (args[i] === '--depth' && args[i + 1]) depth = parseInt(args[++i], 10) || 2;
    else if (args[i] === '--playouts' && args[i + 1]) playouts = parseInt(args[++i], 10) || 0;
    else if (args[i] === '--epochs' && args[i + 1]) epochs = parseInt(args[++i], 10) || 50;
    else if (args[i] === '--arenaGames' && args[i + 1]) arenaGames = parseInt(args[++i], 10) || 30;
    else if (args[i] === '--promoteThreshold' && args[i + 1]) promoteThreshold = parseFloat(args[++i]) || 0.53;
    else if (args[i] === '--maxBuffer' && args[i + 1]) maxBuffer = parseInt(args[++i], 10) || 25000;
    else if (args[i] === '--metaOnly') metaOnly = true;
  }

  const modelsDir = path.resolve(process.cwd(), 'data/models');
  if (!fs.existsSync(modelsDir)) fs.mkdirSync(modelsDir, { recursive: true });

  const champValPath = path.join(modelsDir, 'value_model.json');
  const champPolPath = path.join(modelsDir, 'policy_model.json');
  const candValPath = path.join(modelsDir, 'candidate_value.json');
  const candPolPath = path.join(modelsDir, 'candidate_policy.json');
  const historyPath = path.join(modelsDir, 'training_history.json');

  const history: LoopHistoryEntry[] = fs.existsSync(historyPath)
    ? JSON.parse(fs.readFileSync(historyPath, 'utf-8'))
    : [];

  console.log('==============================================================');
  console.log('🚀 VGC Decision Lab — AlphaZero Champion Auto-Gating RL Loop');
  console.log('==============================================================');
  console.log(`Iterations:        ${iterations}`);
  console.log(`Self-Play / iter:  ${gamesPerIter} games (${workers} workers, depth=${depth}, playouts=${playouts})`);
  console.log(`Replay Buffer:     sliding window max ${maxBuffer} turns`);
  console.log(`Champion Gating:   ${arenaGames} Meta Arena games | promote >= ${(promoteThreshold * 100).toFixed(0)}%\n`);

  for (let iter = 1; iter <= iterations; iter++) {
    console.log(`\n╔══════════════════════════════════════════════════════════════╗`);
    console.log(`║  RL ITERATION ${String(iter).padStart(2)} / ${String(iterations).padStart(2)}  (0 LLM Tokens — Local Mac CPU)        ║`);
    console.log(`╚══════════════════════════════════════════════════════════════╝\n`);

    // 1. Self-play RL data generation across Meta Teams + Custom Teams
    runSubScript('engine/src/ml/selfplay.ts', [
      '--games', String(gamesPerIter),
      '--workers', String(workers),
      '--depth', String(depth),
      '--playouts', String(playouts),
      '--maxBuffer', String(maxBuffer),
      '--append'
    ]);

    // 2. Train Candidate models (warm-starting from current Champion with unique seed; auto-falls back to fresh if stalled!)
    const iterSeed = 100 + history.length * 37 + iter * 13;
    const trainArgs = [
      '--epochs', String(epochs),
      '--seed', String(iterSeed),
      '--valueOut', candValPath,
      '--policyOut', candPolPath
    ];
    if (fs.existsSync(champValPath)) trainArgs.push('--warmStartValue', champValPath);
    if (fs.existsSync(champPolPath)) trainArgs.push('--warmStartPolicy', champPolPath);
    runSubScript('engine/src/ml/train.ts', trainArgs);

    const candVal = FeedforwardMLP.loadFromFile(candValPath);
    const candPol = FeedforwardMLP.loadFromFile(candPolPath);
    const champVal = FeedforwardMLP.loadFromFile(champValPath);
    const champPol = FeedforwardMLP.loadFromFile(champPolPath);

    // Check if an existing compatible Champion exists (same feature dimension)
    const hasCompatibleChampion = !!champVal && champVal.inputDim === BOARD_FEATURE_DIM;

    let vsChampRes = { winRateA: 1.0, eloDeltaA: 0 };
    let promoted = false;

    if (!hasCompatibleChampion) {
      console.log(`\n📌 No existing ${BOARD_FEATURE_DIM}-dim Champion — benchmarking Candidate vs Stage 1 Heuristic...`);
      const res = await runArenaMatchup({
        botA: { label: 'Candidate', mode: candVal ? 'stage3_mlp' : 'heuristic', valueModel: candVal, policyModel: candPol },
        botB: { label: 'Heuristic', mode: 'heuristic' },
        pairs: Math.max(5, Math.floor(arenaGames / 2)),
        depth: 1,
        metaOnly
      });
      vsChampRes = { winRateA: res.winRateA, eloDeltaA: res.eloDeltaA };
      promoted = res.winRateA >= 0.50;
    } else {
      console.log(`\n⚔️  Champion Gating Match: Candidate vs Current Champion (${arenaGames} games on Meta Teams)...`);
      const res = await runArenaMatchup({
        botA: { label: 'Candidate', mode: candVal ? 'stage3_mlp' : 'heuristic', valueModel: candVal, policyModel: candPol },
        botB: { label: 'Champion', mode: champVal ? 'stage3_mlp' : 'heuristic', valueModel: champVal, policyModel: champPol },
        pairs: Math.max(5, Math.floor(arenaGames / 2)),
        depth: 1,
        metaOnly
      });
      vsChampRes = { winRateA: res.winRateA, eloDeltaA: res.eloDeltaA };
      promoted = res.winRateA >= promoteThreshold;
    }

    let heurWR: number | undefined;
    let heurElo: number | undefined;

    if (promoted) {
      // Atomic file promotion (tmp + rename) so the live web UI can run safely while training!
      if (fs.existsSync(candValPath)) {
        const tmpV = `${champValPath}.promote.${Date.now()}`;
        fs.copyFileSync(candValPath, tmpV);
        fs.renameSync(tmpV, champValPath);
      }
      if (fs.existsSync(candPolPath)) {
        const tmpP = `${champPolPath}.promote.${Date.now()}`;
        fs.copyFileSync(candPolPath, tmpP);
        fs.renameSync(tmpP, champPolPath);
      }
      console.log(`\n👑 PROMOTED! Candidate beat threshold (${(vsChampRes.winRateA * 100).toFixed(1)}%, ${vsChampRes.eloDeltaA >= 0 ? '+' : ''}${vsChampRes.eloDeltaA} Elo) -> saved as new Champion!`);

      // Measure new Champion vs Stage 1 Heuristic Baseline
      if (hasCompatibleChampion) {
        const hRes = await runArenaMatchup({
          botA: { label: 'NewChampion', mode: candVal ? 'stage3_mlp' : 'heuristic', valueModel: candVal, policyModel: candPol },
          botB: { label: 'Heuristic', mode: 'heuristic' },
          pairs: Math.max(5, Math.floor(arenaGames / 2)),
          depth: 1,
          metaOnly
        });
        heurWR = hRes.winRateA;
        heurElo = hRes.eloDeltaA;
      } else {
        heurWR = vsChampRes.winRateA;
        heurElo = vsChampRes.eloDeltaA;
      }
    } else {
      console.log(`\n🛡️  KEPT CHAMPION: Candidate scored ${(vsChampRes.winRateA * 100).toFixed(1)}% (< ${(promoteThreshold * 100).toFixed(0)}% threshold). Champion protected from regression.`);
    }

    history.push({
      iteration: history.length + 1,
      timestamp: new Date().toISOString(),
      gamesGenerated: gamesPerIter,
      depth,
      playouts,
      vsChampionWinRate: Number(vsChampRes.winRateA.toFixed(4)),
      vsChampionElo: vsChampRes.eloDeltaA,
      promoted,
      vsHeuristicWinRate: heurWR !== undefined ? Number(heurWR.toFixed(4)) : undefined,
      vsHeuristicElo: heurElo
    });
    fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), 'utf-8');
  }

  console.log(`\n🎉 All ${iterations} RL iterations complete! Training history saved to ${historyPath}`);
}

if (process.argv[1] && /^loop\.(ts|js)$/.test(path.basename(process.argv[1]))) {
  main().catch(err => {
    console.error('RL Loop failed:', err);
    process.exit(1);
  });
}
