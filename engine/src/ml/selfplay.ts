import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { createBattle } from '../simulator.js';
import { loadAndPackTeam } from '../pokepaste.js';
import { evaluateTurnNash, chooseBestForcedSwitch } from '../nash.js';
import { evaluateBoardHeuristic } from '../evaluator.js';
import { generateLegalJointActions, pruneJointActions, scoreJointAction } from '../actions.js';
import { extractBoardFeatures, extractActionFeatures } from './features.js';
import { selectSmartTeamPreview } from './team-preview.js';

export interface SelfPlayValueSample {
  features: number[];
  target: number; // TD(lambda) return in [-1, 1]
  terminalOutcome: number; // +1 or -1
  weight: number;
  turn: number;
  source: 'selfplay';
}

export interface SelfPlayPolicySample {
  features: number[];
  target: number; // Target preference score in [-1, 1] combining Nash prob & -EV loss
  weight: number;
  source: 'selfplay';
}

export interface TeamEntry {
  name: string;
  packed: string;
  size: number;
  isMeta: boolean;
}

function randomBringOrder(teamSize: number): string {
  const arr = Array.from({ length: Math.min(6, teamSize) }, (_, i) => i + 1);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, Math.min(4, arr.length)).join('');
}

export async function loadTeamPool(
  teamsDir: string,
  options: { metaOnly?: boolean } = {}
): Promise<TeamEntry[]> {
  const files: string[] = [];
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return;
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.txt')) files.push(full);
    }
  };
  walk(teamsDir);

  const pool: TeamEntry[] = [];
  for (const f of files) {
    const isMeta = f.includes(`${path.sep}meta${path.sep}`) || path.basename(f).startsWith('meta_');
    if (options.metaOnly && !isMeta) continue;
    try {
      const loaded = await loadAndPackTeam(f);
      if (loaded.team.length >= 4) {
        pool.push({
          name: path.basename(f, '.txt'),
          packed: loaded.packed,
          size: loaded.team.length,
          isMeta
        });
      }
    } catch {}
  }
  return pool;
}

/**
 * Simulates a single self-play game and extracts TD(lambda) Value samples + Nash Policy samples.
 */
export function runSingleSelfPlayGame(
  t1: TeamEntry,
  t2: TeamEntry,
  opts: { depth: number; rollouts: number; playouts?: number; tdLambda: number; epsilon: number }
): { valueSamples: SelfPlayValueSample[]; policySamples: SelfPlayPolicySample[]; winner: 'p1' | 'p2' | 'tie'; turns: number } {
  // 75% matchup-aware Smart Team Preview (with mild noise), 25% random brings for robustness
  const p1Order = Math.random() < 0.75 ? selectSmartTeamPreview(t1.packed, t2.packed, 0.25) : randomBringOrder(t1.size);
  const p2Order = Math.random() < 0.75 ? selectSmartTeamPreview(t2.packed, t1.packed, 0.25) : randomBringOrder(t2.size);

  const battle = createBattle(t1.packed, t2.packed, {
    formatId: 'gen9championsvgc2026regmc',
    p1Name: t1.name,
    p2Name: t2.name,
    p1Order,
    p2Order
  });

  const turnRecords: Array<{ turn: number; features: number[]; nashValue: number }> = [];
  const policySamples: SelfPlayPolicySample[] = [];

  let steps = 0;
  const maxSteps = 90;

  while (!battle.ended && steps < maxSteps) {
    steps++;
    const p1Req = battle.p1.requestState;
    const p2Req = battle.p2.requestState;

    if (!p1Req && !p2Req) {
      if (battle.ended) break;
      battle.commitChoices();
      continue;
    }

    if (battle.p1.activeRequest?.teamPreview || battle.p2.activeRequest?.teamPreview) {
      battle.makeChoices(`team ${p1Order}`, `team ${p2Order}`);
      continue;
    }

    if (p1Req === 'move' && p2Req === 'move') {
      const heur = evaluateBoardHeuristic(battle);
      const boardFeats = extractBoardFeatures(battle, heur);

      // Capture candidate JointActions for BOTH P1 and P2 before advancing (2x Policy training data!)
      const p1Legal = generateLegalJointActions(battle, 'p1');
      const p1Top = pruneJointActions(battle, 'p1', p1Legal, 8);
      const p2Legal = generateLegalJointActions(battle, 'p2');
      const p2Top = pruneJointActions(battle, 'p2', p2Legal, 8);

      const nashRes = evaluateTurnNash(battle, {
        kActions: 8,
        rolloutsPerCell: opts.rollouts,
        depth: opts.depth,
        beamWidth: opts.depth >= 2 ? 3 : 2,
        depth2K: 3,
        playoutTurns: opts.playouts ?? 0,
        deterministic: false
      });

      turnRecords.push({
        turn: battle.turn,
        features: boardFeats,
        nashValue: nashRes.gameValue
      });

      // Extract Policy training samples for P1
      for (let i = 0; i < Math.min(p1Top.length, nashRes.p1Actions.length); i++) {
        const act = p1Top[i];
        const solvedAct = nashRes.p1Actions[i];
        const baseScore = scoreJointAction(battle, 'p1', act);
        const actFeats = extractActionFeatures(battle, 'p1', act, baseScore);

        const evLoss = solvedAct.evLoss ?? 0;
        const target = Math.max(-1, Math.min(1, solvedAct.prob * 0.8 + evLoss * 2.5));
        policySamples.push({
          features: actFeats,
          target: Number(target.toFixed(4)),
          weight: 1.0,
          source: 'selfplay'
        });
      }

      // Extract Policy training samples for P2 (doubles policy training efficiency!)
      for (let j = 0; j < Math.min(p2Top.length, nashRes.p2Actions.length); j++) {
        const act = p2Top[j];
        const solvedAct = nashRes.p2Actions[j];
        const baseScore = scoreJointAction(battle, 'p2', act);
        const actFeats = extractActionFeatures(battle, 'p2', act, baseScore);

        const evLoss = solvedAct.evLoss ?? 0;
        const target = Math.max(-1, Math.min(1, solvedAct.prob * 0.8 + evLoss * 2.5));
        policySamples.push({
          features: actFeats,
          target: Number(target.toFixed(4)),
          weight: 1.0,
          source: 'selfplay'
        });
      }

      // Light epsilon-exploration so dataset includes non-optimal states & punishes
      let p1Choice = nashRes.chosenP1Action.id;
      let p2Choice = nashRes.chosenP2Action.id;
      if (Math.random() < opts.epsilon && nashRes.p1Actions.length > 1) {
        p1Choice = nashRes.p1Actions[Math.floor(Math.random() * nashRes.p1Actions.length)].id;
      }
      if (Math.random() < opts.epsilon && nashRes.p2Actions.length > 1) {
        p2Choice = nashRes.p2Actions[Math.floor(Math.random() * nashRes.p2Actions.length)].id;
      }

      if (!battle.choose('p1', p1Choice)) battle.p1.autoChoose();
      if (!battle.choose('p2', p2Choice)) battle.p2.autoChoose();
      continue;
    }

    if (p1Req) {
      const sw = p1Req === 'switch' ? chooseBestForcedSwitch(battle, 'p1') : 'default';
      if (!battle.choose('p1', sw)) battle.p1.autoChoose();
    }
    if (p2Req) {
      const sw = p2Req === 'switch' ? chooseBestForcedSwitch(battle, 'p2') : 'default';
      if (!battle.choose('p2', sw)) battle.p2.autoChoose();
    }
  }

  let winner: 'p1' | 'p2' | 'tie' = 'tie';
  if (battle.winner === battle.p1.name) winner = 'p1';
  else if (battle.winner === battle.p2.name) winner = 'p2';

  const terminalR = winner === 'p1' ? 1.0 : winner === 'p2' ? -1.0 : 0.0;

  // Backward TD(lambda) return computation:
  // G_t = (1 - lambda) * v_{t+1} + lambda * G_{t+1}, with G_T = R_terminal
  const lambda = opts.tdLambda;
  const valueSamples: SelfPlayValueSample[] = new Array(turnRecords.length);
  let nextReturn = terminalR;

  for (let t = turnRecords.length - 1; t >= 0; t--) {
    const rec = turnRecords[t];
    const target = t === turnRecords.length - 1
      ? terminalR
      : (1 - lambda) * turnRecords[t + 1].nashValue + lambda * nextReturn;
    nextReturn = target;

    valueSamples[t] = {
      features: rec.features,
      target: Number(Math.max(-1, Math.min(1, target)).toFixed(4)),
      terminalOutcome: terminalR,
      weight: 1.0,
      turn: rec.turn,
      source: 'selfplay'
    };
  }

  return { valueSamples, policySamples, winner, turns: battle.turn };
}

async function runWorkerShard(
  games: number,
  depth: number,
  rollouts: number,
  playouts: number,
  shardIdx: number,
  tmpDir: string
) {
  const teamsDir = path.resolve(process.cwd(), 'data/teams');
  const pool = await loadTeamPool(teamsDir);
  if (pool.length < 2) {
    throw new Error(`Need at least 2 teams in ${teamsDir}, found ${pool.length}`);
  }

  const valLines: string[] = [];
  const polLines: string[] = [];

  for (let g = 0; g < games; g++) {
    const i1 = Math.floor(Math.random() * pool.length);
    let i2 = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && i2 === i1) i2 = (i1 + 1) % pool.length;

    const res = runSingleSelfPlayGame(pool[i1], pool[i2], {
      depth,
      rollouts,
      playouts,
      tdLambda: 0.7,
      epsilon: 0.08
    });

    for (const s of res.valueSamples) valLines.push(JSON.stringify(s));
    for (const s of res.policySamples) polLines.push(JSON.stringify(s));
  }

  fs.writeFileSync(path.join(tmpDir, `val_${shardIdx}.jsonl`), valLines.join('\n') + (valLines.length ? '\n' : ''));
  fs.writeFileSync(path.join(tmpDir, `pol_${shardIdx}.jsonl`), polLines.join('\n') + (polLines.length ? '\n' : ''));
  console.log(`  [Worker ${shardIdx}] Finished ${games} games -> ${valLines.length} value samples, ${polLines.length} policy samples`);
}

function trimJsonlBuffer(filePath: string, maxRows: number): number {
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
  let totalGames = 60;
  let workers = Math.max(1, Math.min(8, os.cpus().length - 2));
  let depth = 1;
  let rollouts = 2;
  let playouts = 0;
  let maxBuffer = 25000;
  let isWorker = false;
  let appendMode = false;
  let shardIdx = 0;
  let tmpDir = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--games' && args[i + 1]) totalGames = parseInt(args[++i], 10) || 60;
    else if (args[i] === '--workers' && args[i + 1]) workers = parseInt(args[++i], 10) || 4;
    else if (args[i] === '--depth' && args[i + 1]) depth = parseInt(args[++i], 10) || 1;
    else if (args[i] === '--rollouts' && args[i + 1]) rollouts = parseInt(args[++i], 10) || 2;
    else if (args[i] === '--playouts' && args[i + 1]) playouts = parseInt(args[++i], 10) || 0;
    else if (args[i] === '--maxBuffer' && args[i + 1]) maxBuffer = parseInt(args[++i], 10) || 25000;
    else if (args[i] === '--append') appendMode = true;
    else if (args[i] === '--worker') isWorker = true;
    else if (args[i] === '--shard' && args[i + 1]) shardIdx = parseInt(args[++i], 10) || 0;
    else if (args[i] === '--tmpDir' && args[i + 1]) tmpDir = args[++i];
  }

  if (isWorker) {
    await runWorkerShard(totalGames, depth, rollouts, playouts, shardIdx, tmpDir);
    return;
  }

  const startMs = Date.now();
  const datasetsDir = path.resolve(process.cwd(), 'data/datasets');
  const shardDir = path.join(datasetsDir, `.tmp_selfplay_${Date.now()}`);
  fs.mkdirSync(shardDir, { recursive: true });

  const pool = await loadTeamPool(path.resolve(process.cwd(), 'data/teams'));
  const metaCount = pool.filter(p => p.isMeta).length;
  const customCount = pool.length - metaCount;
  console.log(`=== VGC Decision Lab — Multi-Core Self-Play RL Generator ===`);
  console.log(`Teams in pool: ${pool.length} (${metaCount} real Reg M-C Meta + ${customCount} custom)`);
  console.log(`Games: ${totalGames} | Workers: ${workers} | Search Depth: ${depth} | Playouts: ${playouts} | Rollouts/cell: ${rollouts}\n`);

  const actualWorkers = Math.min(workers, totalGames);
  const basePerWorker = Math.floor(totalGames / actualWorkers);
  const remainder = totalGames % actualWorkers;

  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const scriptFile = path.resolve(process.cwd(), 'engine/src/ml/selfplay.ts');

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
            '--depth', String(depth),
            '--rollouts', String(rollouts),
            '--playouts', String(playouts),
            '--tmpDir', shardDir
          ],
          { stdio: 'inherit', cwd: process.cwd() }
        );
        child.on('exit', code => {
          if (code === 0) resolve();
          else reject(new Error(`Worker ${w} exited with code ${code}`));
        });
      })
    );
  }

  await Promise.all(promises);

  // Merge shards into datasets
  const valOutPath = path.join(datasetsDir, 'selfplay_turns.jsonl');
  const polOutPath = path.join(datasetsDir, 'selfplay_policy.jsonl');

  let mergedVal = '';
  let mergedPol = '';
  for (let w = 0; w < actualWorkers; w++) {
    const vf = path.join(shardDir, `val_${w}.jsonl`);
    const pf = path.join(shardDir, `pol_${w}.jsonl`);
    if (fs.existsSync(vf)) mergedVal += fs.readFileSync(vf, 'utf-8');
    if (fs.existsSync(pf)) mergedPol += fs.readFileSync(pf, 'utf-8');
  }

  if (appendMode) {
    fs.appendFileSync(valOutPath, mergedVal, 'utf-8');
    fs.appendFileSync(polOutPath, mergedPol, 'utf-8');
  } else {
    fs.writeFileSync(valOutPath, mergedVal, 'utf-8');
    fs.writeFileSync(polOutPath, mergedPol, 'utf-8');
  }
  fs.rmSync(shardDir, { recursive: true, force: true });

  // Sliding replay buffer keeps freshest high-Elo iterations
  const totalValCount = trimJsonlBuffer(valOutPath, maxBuffer);
  const totalPolCount = trimJsonlBuffer(polOutPath, maxBuffer * 7);
  const newValCount = mergedVal.trim() ? mergedVal.trim().split('\n').length : 0;
  const newPolCount = mergedPol.trim() ? mergedPol.trim().split('\n').length : 0;
  const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);

  console.log(`\n🎉 Self-play finished in ${elapsedSec}s! (${appendMode ? 'appended, sliding buffer' : 'overwritten'})`);
  console.log(`   Value dataset:  +${newValCount} turns (${totalValCount} kept in buffer) -> ${valOutPath}`);
  console.log(`   Policy dataset: +${newPolCount} action samples (${totalPolCount} kept in buffer) -> ${polOutPath}`);
  console.log(`Next step: run \`npm run ml:train\` to fit value_model.json and policy_model.json.`);
}

if (process.argv[1] && /^selfplay\.(ts|js)$/.test(path.basename(process.argv[1]))) {
  main().catch(err => {
    console.error('Self-play failed:', err);
    process.exit(1);
  });
}
