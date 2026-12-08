import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawnSync } from 'child_process';
import { EntityNNUE } from './nnue.js';
import { EntityPolicyNet } from './policy-net.js';
import { runArenaMatchup } from './arena.js';
import { runStage4Training } from './rl-train.js';

interface RLHistoryEntry {
  iteration: number;
  timestamp: string;
  gamesGenerated: number;
  simsPerTurn: number;
  heuristicWeight: number;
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
    throw new Error(`Step failed: ${scriptRelPath} (exit ${res.status})`);
  }
}

function atomicCopy(src: string, dest: string): void {
  if (!fs.existsSync(src)) return;
  const tmp = `${dest}.promote.${process.pid}.${Date.now()}`;
  fs.copyFileSync(src, tmp);
  fs.renameSync(tmp, dest);
}

/**
 * Annealing schedule for Unleashed Entity-NNUE heuristic anchor weight:
 * starts at 0.35, progressively unleashes toward standalone RL (0.25 -> 0.15 -> 0.08 -> 0.0)
 * as Champions prove themselves in 40-game Meta Arena gating!
 */
function nextAnnealedHeuristicWeight(promotionsSoFar: number): number {
  if (promotionsSoFar <= 0) return 0.35;
  if (promotionsSoFar === 1) return 0.25;
  if (promotionsSoFar === 2) return 0.15;
  if (promotionsSoFar === 3) return 0.08;
  return 0.0;
}

async function main() {
  const args = process.argv.slice(2);
  let iterations = 8;
  let gamesPerIter = 200;
  let workers = Math.max(1, Math.min(8, os.cpus().length - 2));
  let sims = 64;
  let epochs = 35;
  let arenaGames = 40;
  let promoteThreshold = 0.55; // Strict 22/40 wins eliminates coin-flip promotions!
  let maxBuffer = 35000;
  let metaOnly = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--iterations' && args[i + 1]) iterations = parseInt(args[++i], 10) || 8;
    else if (args[i] === '--games' && args[i + 1]) gamesPerIter = parseInt(args[++i], 10) || 200;
    else if (args[i] === '--workers' && args[i + 1]) workers = parseInt(args[++i], 10) || 6;
    else if (args[i] === '--sims' && args[i + 1]) sims = parseInt(args[++i], 10) || 64;
    else if (args[i] === '--epochs' && args[i + 1]) epochs = parseInt(args[++i], 10) || 35;
    else if (args[i] === '--arenaGames' && args[i + 1]) arenaGames = parseInt(args[++i], 10) || 40;
    else if (args[i] === '--promoteThreshold' && args[i + 1]) promoteThreshold = parseFloat(args[++i]) || 0.55;
    else if (args[i] === '--maxBuffer' && args[i + 1]) maxBuffer = parseInt(args[++i], 10) || 35000;
    else if (args[i] === '--metaOnly') metaOnly = true;
  }

  const modelsDir = path.resolve(process.cwd(), 'data/models');
  if (!fs.existsSync(modelsDir)) fs.mkdirSync(modelsDir, { recursive: true });

  const champValPath = path.join(modelsDir, 'nnue_value.json');
  const champPolPath = path.join(modelsDir, 'nnue_policy.json');
  const champPrevPath = path.join(modelsDir, 'nnue_preview.json');

  const candValPath = path.join(modelsDir, 'candidate_nnue_value.json');
  const candPolPath = path.join(modelsDir, 'candidate_nnue_policy.json');
  const candPrevPath = path.join(modelsDir, 'candidate_nnue_preview.json');
  const historyPath = path.join(modelsDir, 'rl_history.json');

  const history: RLHistoryEntry[] = fs.existsSync(historyPath)
    ? JSON.parse(fs.readFileSync(historyPath, 'utf-8'))
    : [];

  let promotionsCount = history.filter(h => h.promoted).length;

  console.log('==================================================================');
  console.log('🧠 Stage 4 — Unleashed Entity-NNUE + PUCT-MCTS AlphaZero RL Loop');
  console.log('==================================================================');
  console.log(`Iterations:       ${iterations}`);
  console.log(`Self-Play / iter: ${gamesPerIter} PUCT-MCTS games (${workers} cores, ${sims} sims/turn)`);
  console.log(`Champion Gate:    ${arenaGames} Meta Arena games | promote >= ${(promoteThreshold * 100).toFixed(0)}%`);
  console.log(`Promotions so far: ${promotionsCount} (next heuristicWeight=${nextAnnealedHeuristicWeight(promotionsCount)})\n`);

  for (let iter = 1; iter <= iterations; iter++) {
    const heurWeight = nextAnnealedHeuristicWeight(promotionsCount);

    console.log(`\n╔══════════════════════════════════════════════════════════════════╗`);
    console.log(`║  STAGE 4 RL ITER ${String(iter).padStart(2)} / ${String(iterations).padStart(2)}  (0 LLM Tokens | heurWeight=${heurWeight.toFixed(2)})  ║`);
    console.log(`╚══════════════════════════════════════════════════════════════════╝\n`);

    // 1. Multi-Core Simultaneous PUCT-MCTS Self-Play RL
    runSubScript('engine/src/ml/rl-selfplay.ts', [
      '--games', String(gamesPerIter),
      '--workers', String(workers),
      '--sims', String(sims),
      '--maxBuffer', String(maxBuffer),
      '--append'
    ]);

    // 2. Train Stage 4 Candidate (Entity-NNUE Value + Softmax Policy + 6v6 Preview Net)
    const iterSeed = 200 + history.length * 41 + iter * 17;
    await runStage4Training({
      epochs,
      seed: iterSeed,
      heuristicWeight: heurWeight,
      valueOut: candValPath,
      policyOut: candPolPath,
      previewOut: candPrevPath,
      warmStartValue: fs.existsSync(champValPath) ? champValPath : undefined,
      warmStartPolicy: fs.existsSync(champPolPath) ? champPolPath : undefined,
      warmStartPreview: fs.existsSync(champPrevPath) ? champPrevPath : undefined
    });

    const candVal = EntityNNUE.loadFromFile(candValPath);
    const candPol = EntityPolicyNet.loadFromFile(candPolPath);
    const candPrev = EntityPolicyNet.loadFromFile(candPrevPath);
    const champVal = EntityNNUE.loadFromFile(champValPath);
    const champPol = EntityPolicyNet.loadFromFile(champPolPath);
    const champPrev = EntityPolicyNet.loadFromFile(champPrevPath);

    const pairs = Math.max(5, Math.floor(arenaGames / 2));
    let vsChampRes = { winRateA: 0, eloDeltaA: 0 };
    let promoted = false;

    if (!champVal) {
      console.log('\n📌 First Stage 4 NNUE Champion benchmark vs Stage 1 Heuristic...');
      const res = await runArenaMatchup({
        botA: { label: 'NNUE_Cand', mode: 'stage4_nnue', nnueValueModel: candVal, nnuePolicyModel: candPol, nnuePreviewModel: candPrev },
        botB: { label: 'Heuristic', mode: 'heuristic' },
        pairs,
        depth: 1,
        metaOnly
      });
      vsChampRes = { winRateA: res.winRateA, eloDeltaA: res.eloDeltaA };
      promoted = res.winRateA >= 0.525;
    } else {
      console.log(`\n⚔️  Champion Gate: Stage 4 Candidate vs Current NNUE Champion (${arenaGames} Meta games)...`);
      const res = await runArenaMatchup({
        botA: { label: 'NNUE_Cand', mode: 'stage4_nnue', nnueValueModel: candVal, nnuePolicyModel: candPol, nnuePreviewModel: candPrev },
        botB: { label: 'NNUE_Champ', mode: 'stage4_nnue', nnueValueModel: champVal, nnuePolicyModel: champPol, nnuePreviewModel: champPrev },
        pairs,
        depth: 1,
        metaOnly
      });
      vsChampRes = { winRateA: res.winRateA, eloDeltaA: res.eloDeltaA };
      promoted = res.winRateA >= promoteThreshold;
    }

    let heurWR: number | undefined;
    let heurElo: number | undefined;

    // Anti-drift safety gate: verify Candidate also beats Stage 1 Heuristic (>= 52.5%) before promoting!
    if (promoted && champVal) {
      const hRes = await runArenaMatchup({
        botA: { label: 'NNUE_Cand', mode: 'stage4_nnue', nnueValueModel: candVal, nnuePolicyModel: candPol, nnuePreviewModel: candPrev },
        botB: { label: 'Heuristic', mode: 'heuristic' },
        pairs: Math.max(5, Math.floor(arenaGames / 2)),
        depth: 1,
        metaOnly
      });
      heurWR = hRes.winRateA;
      heurElo = hRes.eloDeltaA;
      if (heurWR < 0.525) {
        promoted = false;
        console.log(`\n🛡️  BLOCKED PROMOTION (Anti-Drift Gate): Candidate beat Champion (${(vsChampRes.winRateA * 100).toFixed(1)}%) but scored ${(heurWR * 100).toFixed(1)}% vs Heuristic (< 52.5%).`);
      }
    } else if (promoted && !champVal) {
      heurWR = vsChampRes.winRateA;
      heurElo = vsChampRes.eloDeltaA;
    }

    if (promoted) {
      atomicCopy(candValPath, champValPath);
      atomicCopy(candPolPath, champPolPath);
      atomicCopy(candPrevPath, champPrevPath);
      promotionsCount++;
      console.log(
        `\n👑 PROMOTED NEW STAGE 4 CHAMPION! (${(vsChampRes.winRateA * 100).toFixed(1)}%, ` +
        `${vsChampRes.eloDeltaA >= 0 ? '+' : ''}${vsChampRes.eloDeltaA} Elo` +
        `${heurWR !== undefined ? ` | ${(heurWR * 100).toFixed(1)}% vs Heuristic` : ''})`
      );
    } else {
      // Always promote improved 6v6 Preview Net if no Champion Preview existed yet
      if (!champPrev && candPrev) atomicCopy(candPrevPath, champPrevPath);
      console.log(`\n🛡️  KEPT CHAMPION: Candidate scored ${(vsChampRes.winRateA * 100).toFixed(1)}% (< ${(promoteThreshold * 100).toFixed(0)}% gate).`);
    }

    history.push({
      iteration: history.length + 1,
      timestamp: new Date().toISOString(),
      gamesGenerated: gamesPerIter,
      simsPerTurn: sims,
      heuristicWeight: heurWeight,
      vsChampionWinRate: Number(vsChampRes.winRateA.toFixed(4)),
      vsChampionElo: vsChampRes.eloDeltaA,
      promoted,
      vsHeuristicWinRate: heurWR !== undefined ? Number(heurWR.toFixed(4)) : undefined,
      vsHeuristicElo: heurElo
    });
    fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), 'utf-8');
  }

  console.log(`\n🎉 All ${iterations} Stage 4 RL iterations complete! History saved to ${historyPath}`);
}

if (process.argv[1] && process.argv[1].includes('rl-loop')) {
  main().catch(err => {
    console.error('Stage 4 RL Loop failed:', err);
    process.exit(1);
  });
}
