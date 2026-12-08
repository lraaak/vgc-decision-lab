import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { createBattle } from '../simulator.js';
import { evaluateBoardHeuristic } from '../evaluator.js';
import { chooseBestForcedSwitch } from '../nash.js';
import { scoreJointAction } from '../actions.js';
import { loadTeamPool, TeamEntry } from './selfplay.js';
import {
  EntityBoardInput,
  EntityActionInput,
  extractEntityBoardFeatures,
  extractEntityActionFeatures
} from './entity-features.js';
import { runSimultaneousMCTS } from './mcts.js';
import { selectNeuralTeamPreview } from './preview-net.js';

export interface RLValueSample {
  entity: EntityBoardInput;
  target: number; // TD(lambda) return in [-1, 1]
  terminalOutcome: number;
  weight: number;
  turn: number;
  source: 'rl_mcts';
}

export interface RLPolicyGroupSample {
  actions: EntityActionInput[];
  targetProbs: number[]; // exact PUCT visit distribution (sums to 1)
  weight: number;
  source: 'rl_mcts';
}

export interface RLPreviewOutcomeSample {
  myPacked: string;
  oppPacked: string;
  bringOrder: string;
  won: boolean;
  weight: number;
}

function runSingleMCTSSelfPlayGame(
  t1: TeamEntry,
  t2: TeamEntry,
  opts: { sims: number; maxActions: number; maxDepth: number; tdLambda: number }
): {
  valueSamples: RLValueSample[];
  policyGroups: RLPolicyGroupSample[];
  previewSamples: RLPreviewOutcomeSample[];
  winner: 'p1' | 'p2' | 'tie';
  turns: number;
} {
  // Explore 4-of-6 brings via Neural Team Preview (temp=0.75 for exploration)
  const p1Order = selectNeuralTeamPreview(t1.packed, t2.packed, 0.75);
  const p2Order = selectNeuralTeamPreview(t2.packed, t1.packed, 0.75);

  const battle = createBattle(t1.packed, t2.packed, {
    formatId: 'gen9championsvgc2026regmc',
    p1Name: t1.name,
    p2Name: t2.name,
    p1Order,
    p2Order
  });

  const turnRecords: Array<{ turn: number; entity: EntityBoardInput; mctsValue: number }> = [];
  const policyGroups: RLPolicyGroupSample[] = [];

  let steps = 0;
  while (!battle.ended && steps < 90) {
    steps++;
    const r1 = battle.p1.requestState;
    const r2 = battle.p2.requestState;

    if (!r1 && !r2) {
      if (battle.ended) break;
      battle.commitChoices();
      continue;
    }

    if (battle.p1.activeRequest?.teamPreview || battle.p2.activeRequest?.teamPreview) {
      battle.makeChoices(`team ${p1Order}`, `team ${p2Order}`);
      continue;
    }

    if (r1 === 'move' && r2 === 'move') {
      const heur = evaluateBoardHeuristic(battle);
      const entity = extractEntityBoardFeatures(battle, heur);

      // AlphaZero temperature schedule: explore more in turns 1-3, sharpen later
      const temp = battle.turn <= 3 ? 0.95 : 0.25;
      const mctsRes = runSimultaneousMCTS(battle, {
        simulations: opts.sims,
        maxActions: opts.maxActions,
        maxDepth: opts.maxDepth,
        cPuct: 1.35,
        dirichletEps: 0.25,
        temperature: temp
      });

      turnRecords.push({
        turn: battle.turn,
        entity,
        mctsValue: mctsRes.rootValue
      });

      // Record Listwise Softmax Policy Group for P1
      if (mctsRes.p1Actions.length >= 2) {
        const p1Inputs = mctsRes.p1Actions.map(a => {
          const base = a.score ?? scoreJointAction(battle, 'p1', a);
          return extractEntityActionFeatures(battle, 'p1', a, base);
        });
        policyGroups.push({
          actions: p1Inputs,
          targetProbs: mctsRes.p1Probs,
          weight: 1.0,
          source: 'rl_mcts'
        });
      }

      // Record Listwise Softmax Policy Group for P2
      if (mctsRes.p2Actions.length >= 2) {
        const p2Inputs = mctsRes.p2Actions.map(a => {
          const base = a.score ?? scoreJointAction(battle, 'p2', a);
          return extractEntityActionFeatures(battle, 'p2', a, base);
        });
        policyGroups.push({
          actions: p2Inputs,
          targetProbs: mctsRes.p2Probs,
          weight: 1.0,
          source: 'rl_mcts'
        });
      }

      if (!battle.choose('p1', mctsRes.chosenP1Action.id)) battle.p1.autoChoose();
      if (!battle.choose('p2', mctsRes.chosenP2Action.id)) battle.p2.autoChoose();
      continue;
    }

    if (r1) {
      const sw = r1 === 'switch' ? chooseBestForcedSwitch(battle, 'p1') : 'default';
      if (!battle.choose('p1', sw)) battle.p1.autoChoose();
    }
    if (r2) {
      const sw = r2 === 'switch' ? chooseBestForcedSwitch(battle, 'p2') : 'default';
      if (!battle.choose('p2', sw)) battle.p2.autoChoose();
    }
  }

  let winner: 'p1' | 'p2' | 'tie' = 'tie';
  if (battle.winner === battle.p1.name) winner = 'p1';
  else if (battle.winner === battle.p2.name) winner = 'p2';
  const terminalR = winner === 'p1' ? 1.0 : winner === 'p2' ? -1.0 : 0.0;

  // Backward TD(lambda) value returns
  const lambda = opts.tdLambda;
  const valueSamples: RLValueSample[] = new Array(turnRecords.length);
  let nextReturn = terminalR;

  for (let t = turnRecords.length - 1; t >= 0; t--) {
    const rec = turnRecords[t];
    const target = t === turnRecords.length - 1
      ? terminalR
      : (1 - lambda) * turnRecords[t + 1].mctsValue + lambda * nextReturn;
    nextReturn = target;

    valueSamples[t] = {
      entity: rec.entity,
      target: Number(Math.max(-1, Math.min(1, target)).toFixed(4)),
      terminalOutcome: terminalR,
      weight: 1.0,
      turn: rec.turn,
      source: 'rl_mcts'
    };
  }

  const previewSamples: RLPreviewOutcomeSample[] = [];
  if (winner !== 'tie') {
    previewSamples.push({
      myPacked: t1.packed,
      oppPacked: t2.packed,
      bringOrder: p1Order,
      won: winner === 'p1',
      weight: 1.0
    });
    previewSamples.push({
      myPacked: t2.packed,
      oppPacked: t1.packed,
      bringOrder: p2Order,
      won: winner === 'p2',
      weight: 1.0
    });
  }

  return { valueSamples, policyGroups, previewSamples, winner, turns: battle.turn };
}

async function runWorkerShard(
  games: number,
  sims: number,
  maxActions: number,
  maxDepth: number,
  shardIdx: number,
  tmpDir: string
) {
  const pool = await loadTeamPool(path.resolve(process.cwd(), 'data/teams'));
  if (pool.length < 2) throw new Error('Need >= 2 teams in data/teams/');

  const valLines: string[] = [];
  const polLines: string[] = [];
  const prevLines: string[] = [];

  for (let g = 0; g < games; g++) {
    const i1 = Math.floor(Math.random() * pool.length);
    let i2 = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && i2 === i1) i2 = (i1 + 1) % pool.length;

    const res = runSingleMCTSSelfPlayGame(pool[i1], pool[i2], {
      sims,
      maxActions,
      maxDepth,
      tdLambda: 0.75
    });

    for (const v of res.valueSamples) valLines.push(JSON.stringify(v));
    for (const p of res.policyGroups) polLines.push(JSON.stringify(p));
    for (const pr of res.previewSamples) prevLines.push(JSON.stringify(pr));
  }

  fs.writeFileSync(path.join(tmpDir, `rl_val_${shardIdx}.jsonl`), valLines.join('\n') + (valLines.length ? '\n' : ''));
  fs.writeFileSync(path.join(tmpDir, `rl_pol_${shardIdx}.jsonl`), polLines.join('\n') + (polLines.length ? '\n' : ''));
  fs.writeFileSync(path.join(tmpDir, `rl_prev_${shardIdx}.jsonl`), prevLines.join('\n') + (prevLines.length ? '\n' : ''));
  console.log(`  [RL Worker ${shardIdx}] ${games} MCTS games -> ${valLines.length} turns, ${polLines.length} policy groups`);
}

function trimBuffer(filePath: string, maxRows: number): number {
  if (!fs.existsSync(filePath)) return 0;
  const lines = fs.readFileSync(filePath, 'utf-8').split('\n').filter(Boolean);
  if (lines.length > maxRows) {
    const kept = lines.slice(lines.length - maxRows);
    fs.writeFileSync(filePath, kept.join('\n') + '\n', 'utf-8');
    return kept.length;
  }
  return lines.length;
}

async function main() {
  const args = process.argv.slice(2);
  let totalGames = 160;
  let workers = Math.max(1, Math.min(8, os.cpus().length - 2));
  let sims = 64;
  let maxActions = 10;
  let maxDepth = 5;
  let maxBuffer = 35000;
  let appendMode = false;
  let isWorker = false;
  let shardIdx = 0;
  let tmpDir = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--games' && args[i + 1]) totalGames = parseInt(args[++i], 10) || 160;
    else if (args[i] === '--workers' && args[i + 1]) workers = parseInt(args[++i], 10) || 6;
    else if (args[i] === '--sims' && args[i + 1]) sims = parseInt(args[++i], 10) || 64;
    else if (args[i] === '--maxActions' && args[i + 1]) maxActions = parseInt(args[++i], 10) || 10;
    else if (args[i] === '--maxDepth' && args[i + 1]) maxDepth = parseInt(args[++i], 10) || 5;
    else if (args[i] === '--maxBuffer' && args[i + 1]) maxBuffer = parseInt(args[++i], 10) || 35000;
    else if (args[i] === '--append') appendMode = true;
    else if (args[i] === '--worker') isWorker = true;
    else if (args[i] === '--shard' && args[i + 1]) shardIdx = parseInt(args[++i], 10) || 0;
    else if (args[i] === '--tmpDir' && args[i + 1]) tmpDir = args[++i];
  }

  if (isWorker) {
    await runWorkerShard(totalGames, sims, maxActions, maxDepth, shardIdx, tmpDir);
    return;
  }

  const startMs = Date.now();
  const datasetsDir = path.resolve(process.cwd(), 'data/datasets');
  const shardDir = path.join(datasetsDir, `.tmp_rl_mcts_${Date.now()}`);
  fs.mkdirSync(shardDir, { recursive: true });

  const pool = await loadTeamPool(path.resolve(process.cwd(), 'data/teams'));
  const metaCount = pool.filter(p => p.isMeta).length;
  console.log(`=== Stage 4 — Multi-Core Simultaneous PUCT-MCTS Self-Play RL ===`);
  console.log(`Teams: ${pool.length} (${metaCount} real Reg M-C Meta + ${pool.length - metaCount} custom)`);
  console.log(`Games: ${totalGames} | Workers: ${workers} | Sims/turn: ${sims} | MaxDepth: ${maxDepth} | TopK: ${maxActions}\n`);

  const actualWorkers = Math.min(workers, totalGames);
  const basePerWorker = Math.floor(totalGames / actualWorkers);
  const remainder = totalGames % actualWorkers;

  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const scriptFile = path.resolve(process.cwd(), 'engine/src/ml/rl-selfplay.ts');

  const promises: Promise<void>[] = [];
  for (let w = 0; w < actualWorkers; w++) {
    const gCount = basePerWorker + (w < remainder ? 1 : 0);
    promises.push(
      new Promise<void>((resolve, reject) => {
        const child = spawn(
          tsxBin,
          [
            scriptFile,
            '--worker',
            '--shard', String(w),
            '--games', String(gCount),
            '--sims', String(sims),
            '--maxActions', String(maxActions),
            '--maxDepth', String(maxDepth),
            '--tmpDir', shardDir
          ],
          { stdio: 'inherit', cwd: process.cwd() }
        );
        child.on('exit', code => {
          if (code === 0) resolve();
          else reject(new Error(`RL Worker ${w} exited with code ${code}`));
        });
      })
    );
  }

  await Promise.all(promises);

  const valPath = path.join(datasetsDir, 'rl_value.jsonl');
  const polPath = path.join(datasetsDir, 'rl_policy.jsonl');
  const prevPath = path.join(datasetsDir, 'rl_preview.jsonl');

  let mergedVal = '';
  let mergedPol = '';
  let mergedPrev = '';
  for (let w = 0; w < actualWorkers; w++) {
    const vf = path.join(shardDir, `rl_val_${w}.jsonl`);
    const pf = path.join(shardDir, `rl_pol_${w}.jsonl`);
    const prf = path.join(shardDir, `rl_prev_${w}.jsonl`);
    if (fs.existsSync(vf)) mergedVal += fs.readFileSync(vf, 'utf-8');
    if (fs.existsSync(pf)) mergedPol += fs.readFileSync(pf, 'utf-8');
    if (fs.existsSync(prf)) mergedPrev += fs.readFileSync(prf, 'utf-8');
  }

  if (appendMode) {
    fs.appendFileSync(valPath, mergedVal, 'utf-8');
    fs.appendFileSync(polPath, mergedPol, 'utf-8');
    fs.appendFileSync(prevPath, mergedPrev, 'utf-8');
  } else {
    fs.writeFileSync(valPath, mergedVal, 'utf-8');
    fs.writeFileSync(polPath, mergedPol, 'utf-8');
    fs.writeFileSync(prevPath, mergedPrev, 'utf-8');
  }
  fs.rmSync(shardDir, { recursive: true, force: true });

  const totalVal = trimBuffer(valPath, maxBuffer);
  const totalPol = trimBuffer(polPath, maxBuffer);
  const totalPrev = trimBuffer(prevPath, 12000);
  const elapsed = ((Date.now() - startMs) / 1000).toFixed(1);

  console.log(`\n🎉 PUCT-MCTS Self-Play complete in ${elapsed}s (${(totalGames / Math.max(0.1, Number(elapsed))).toFixed(2)} games/sec)!`);
  console.log(`   Value buffer:   ${totalVal} entity turns -> ${valPath}`);
  console.log(`   Policy buffer:  ${totalPol} PUCT groups  -> ${polPath}`);
  console.log(`   Preview buffer: ${totalPrev} 6v6 outcomes -> ${prevPath}`);
}

if (process.argv[1] && process.argv[1].includes('rl-selfplay')) {
  main().catch(err => {
    console.error('RL Self-Play failed:', err);
    process.exit(1);
  });
}
