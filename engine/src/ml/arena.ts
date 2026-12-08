import path from 'path';
import { createBattle } from '../simulator.js';
import { evaluateTurnNash, chooseBestForcedSwitch } from '../nash.js';
import { loadTeamPool, TeamEntry } from './selfplay.js';
import { selectSmartTeamPreview } from './team-preview.js';
import { FeedforwardMLP } from './mlp.js';
import { EntityNNUE } from './nnue.js';
import { EntityPolicyNet } from './policy-net.js';
import { runSimultaneousMCTS } from './mcts.js';
import {
  setEvaluatorMode,
  setPolicyModelEnabled,
  getValueModel,
  getPolicyModel,
  getNNUEValueModel,
  getNNUEPolicyModel,
  getNNUEPreviewModel,
  clearModelCaches,
  setModelOverrides,
  setNNUEModelOverrides,
  clearModelOverrides
} from './model-loader.js';

export interface BotConfig {
  label: string;
  mode: 'heuristic' | 'stage3_mlp' | 'stage4_nnue';
  searchMode?: 'nash' | 'mcts';
  mctsSims?: number;
  valueModel?: FeedforwardMLP | null;
  policyModel?: FeedforwardMLP | null;
  nnueValueModel?: EntityNNUE | null;
  nnuePolicyModel?: EntityPolicyNet | null;
  nnuePreviewModel?: EntityPolicyNet | null;
}

export interface ArenaResult {
  botAWins: number;
  botBWins: number;
  ties: number;
  totalGames: number;
  winRateA: number;
  eloDeltaA: number;
  avgMoveMs: number;
}

function applyBotConfig(bot: BotConfig): void {
  clearModelOverrides();
  if (bot.mode === 'heuristic') {
    setEvaluatorMode('heuristic');
    setPolicyModelEnabled(false);
    return;
  }

  if (bot.mode === 'stage3_mlp') {
    setEvaluatorMode('learned');
    setPolicyModelEnabled(!!bot.policyModel);
    setModelOverrides(bot.valueModel ?? null, bot.policyModel ?? null);
    setNNUEModelOverrides(null, null, null);
    return;
  }

  // stage4_nnue
  setEvaluatorMode('nnue');
  setPolicyModelEnabled(true);
  setNNUEModelOverrides(
    bot.nnueValueModel ?? null,
    bot.nnuePolicyModel ?? null,
    bot.nnuePreviewModel ?? null
  );
}

function chooseBotMove(
  battle: any,
  sideId: 'p1' | 'p2',
  bot: BotConfig,
  depth: number,
  playouts: number
): string {
  applyBotConfig(bot);
  if (bot.searchMode === 'mcts') {
    const res = runSimultaneousMCTS(battle, {
      simulations: bot.mctsSims ?? 48,
      maxActions: 8,
      maxDepth: 4,
      dirichletEps: 0,
      temperature: 0
    });
    return sideId === 'p1' ? res.chosenP1Action.id : res.chosenP2Action.id;
  }

  const res = evaluateTurnNash(battle, {
    kActions: 8,
    rolloutsPerCell: 2,
    depth,
    beamWidth: 3,
    depth2K: 3,
    playoutTurns: playouts,
    deterministic: false
  });
  return sideId === 'p1' ? res.chosenP1Action.id : res.chosenP2Action.id;
}

function playArenaGame(
  p1Packed: string,
  p2Packed: string,
  p1Order: string,
  p2Order: string,
  p1Bot: BotConfig,
  p2Bot: BotConfig,
  depth = 1,
  playouts = 0
): { winner: 'p1' | 'p2' | 'tie'; turns: number; avgMs: number } {
  const battle = createBattle(p1Packed, p2Packed, {
    formatId: 'gen9championsvgc2026regmc',
    p1Name: p1Bot.label,
    p2Name: p2Bot.label,
    p1Order,
    p2Order
  });

  let steps = 0;
  let totalTurnMs = 0;
  let moveTurns = 0;

  while (!battle.ended && steps < 90) {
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
      const t0 = Date.now();
      const c1 = chooseBotMove(battle, 'p1', p1Bot, depth, playouts);
      const c2 = chooseBotMove(battle, 'p2', p2Bot, depth, playouts);
      totalTurnMs += (Date.now() - t0) / 2;
      moveTurns++;

      if (!battle.choose('p1', c1)) battle.p1.autoChoose();
      if (!battle.choose('p2', c2)) battle.p2.autoChoose();
      continue;
    }

    if (p1Req) {
      applyBotConfig(p1Bot);
      const sw = p1Req === 'switch' ? chooseBestForcedSwitch(battle, 'p1') : 'default';
      if (!battle.choose('p1', sw)) battle.p1.autoChoose();
    }
    if (p2Req) {
      applyBotConfig(p2Bot);
      const sw = p2Req === 'switch' ? chooseBestForcedSwitch(battle, 'p2') : 'default';
      if (!battle.choose('p2', sw)) battle.p2.autoChoose();
    }
  }

  let winner: 'p1' | 'p2' | 'tie' = 'tie';
  if (battle.winner === battle.p1.name) winner = 'p1';
  else if (battle.winner === battle.p2.name) winner = 'p2';

  return {
    winner,
    turns: battle.turn,
    avgMs: moveTurns > 0 ? Math.round(totalTurnMs / moveTurns) : 0
  };
}

function buildMetaPriorityPool(allTeams: TeamEntry[], metaOnly: boolean): { pool: TeamEntry[]; metaCount: number; customCount: number } {
  const meta = allTeams.filter(t => t.isMeta);
  const custom = allTeams.filter(t => !t.isMeta);

  if (metaOnly && meta.length >= 2) {
    return { pool: meta, metaCount: meta.length, customCount: 0 };
  }
  if (meta.length >= 2) {
    return { pool: [...meta, ...custom], metaCount: meta.length, customCount: custom.length };
  }
  return { pool: allTeams, metaCount: meta.length, customCount: custom.length };
}

export async function runArenaMatchup(opts: {
  botA: BotConfig;
  botB: BotConfig;
  pairs: number;
  depth?: number;
  playouts?: number;
  metaOnly?: boolean;
  verbose?: boolean;
}): Promise<ArenaResult> {
  const depth = opts.depth ?? 1;
  const playouts = opts.playouts ?? 0;
  const verbose = opts.verbose ?? true;

  const allTeams = await loadTeamPool(path.resolve(process.cwd(), 'data/teams'));
  const { pool, metaCount, customCount } = buildMetaPriorityPool(allTeams, !!opts.metaOnly);
  if (pool.length < 2) {
    throw new Error('Need at least 2 teams in data/teams/ to run arena benchmark.');
  }

  if (verbose) {
    console.log(`=== VGC Decision Lab — Meta A/B Arena Benchmark ===`);
    console.log(`Bot A:     ${opts.botA.label} (${opts.botA.mode}${opts.botA.searchMode === 'mcts' ? ', MCTS' : ''})`);
    console.log(`Bot B:     ${opts.botB.label} (${opts.botB.mode}${opts.botB.searchMode === 'mcts' ? ', MCTS' : ''})`);
    console.log(`Team Pool: ${pool.length} teams (${metaCount} real Reg M-C Meta + ${customCount} custom)`);
    console.log(`Matchups:  ${opts.pairs} side-swapped pairs (${opts.pairs * 2} games) | Depth=${depth} | Playouts=${playouts}\n`);
  }

  let botAWins = 0;
  let botBWins = 0;
  let ties = 0;
  let totalAvgMs = 0;

  for (let p = 0; p < opts.pairs; p++) {
    const tA = pool[p % pool.length];
    const tB = pool[(p + 1 + Math.floor(p / pool.length)) % pool.length];
    // Identical Smart Team Preview brings across side-swap for exact fairness
    applyBotConfig(opts.botA);
    const orderA = selectSmartTeamPreview(tA.packed, tB.packed, 0);
    const orderB = selectSmartTeamPreview(tB.packed, tA.packed, 0);

    const g1 = playArenaGame(tA.packed, tB.packed, orderA, orderB, opts.botA, opts.botB, depth, playouts);
    if (g1.winner === 'p1') botAWins++;
    else if (g1.winner === 'p2') botBWins++;
    else ties++;

    const g2 = playArenaGame(tA.packed, tB.packed, orderA, orderB, opts.botB, opts.botA, depth, playouts);
    if (g2.winner === 'p2') botAWins++;
    else if (g2.winner === 'p1') botBWins++;
    else ties++;

    totalAvgMs += (g1.avgMs + g2.avgMs) / 2;

    if (verbose) {
      const g1Tag = g1.winner === 'p1' ? opts.botA.label : g1.winner === 'p2' ? opts.botB.label : 'Tie';
      const g2Tag = g2.winner === 'p2' ? opts.botA.label : g2.winner === 'p1' ? opts.botB.label : 'Tie';
      console.log(
        `  Pair ${String(p + 1).padStart(2)}/${opts.pairs} [${tA.name} vs ${tB.name}]: ` +
        `G1=${g1Tag} (${g1.turns}t) | G2=${g2Tag} (${g2.turns}t)`
      );
    }
  }

  clearModelOverrides();
  setEvaluatorMode('auto');
  setPolicyModelEnabled(true);

  const totalGames = botAWins + botBWins + ties;
  const winRateA = (botAWins + 0.5 * ties) / Math.max(1, totalGames);
  const clampedWR = Math.max(0.01, Math.min(0.99, winRateA));
  const eloDeltaA = Math.round(-400 * Math.log10(1 / clampedWR - 1));
  const avgMoveMs = Math.round(totalAvgMs / Math.max(1, opts.pairs));

  if (verbose) {
    console.log('\n==============================================');
    console.log(`🏆 ARENA RESULTS (${totalGames} games, side-swapped on Meta Pool):`);
    console.log(`   ${opts.botA.label} Wins: ${botAWins} (${(winRateA * 100).toFixed(1)}%)`);
    console.log(`   ${opts.botB.label} Wins: ${botBWins}`);
    console.log(`   Ties:               ${ties}`);
    console.log(`   Estimated Elo Diff: ${eloDeltaA >= 0 ? `+${eloDeltaA}` : eloDeltaA} Elo`);
    console.log(`   Avg Move Time:      ${avgMoveMs} ms/turn`);
    console.log('==============================================');
  }

  return { botAWins, botBWins, ties, totalGames, winRateA, eloDeltaA, avgMoveMs };
}

async function main() {
  const args = process.argv.slice(2);
  let pairs = 15; // 30 games default
  let depth = 1;
  let playouts = 0;
  let metaOnly = false;
  let vsStage3 = false;
  let useMcts = false;
  let mctsSims = 48;
  let candValuePath = '';
  let candPolicyPath = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--games' && args[i + 1]) pairs = Math.max(1, Math.floor((parseInt(args[++i], 10) || 30) / 2));
    else if (args[i] === '--depth' && args[i + 1]) depth = parseInt(args[++i], 10) || 1;
    else if (args[i] === '--playouts' && args[i + 1]) playouts = parseInt(args[++i], 10) || 0;
    else if (args[i] === '--metaOnly') metaOnly = true;
    else if (args[i] === '--vsStage3') vsStage3 = true;
    else if (args[i] === '--mcts') useMcts = true;
    else if (args[i] === '--sims' && args[i + 1]) mctsSims = parseInt(args[++i], 10) || 48;
    else if (args[i] === '--candidateValue' && args[i + 1]) candValuePath = path.resolve(args[++i]);
    else if (args[i] === '--candidatePolicy' && args[i + 1]) candPolicyPath = path.resolve(args[++i]);
  }

  clearModelCaches();
  clearModelOverrides();
  setEvaluatorMode('auto');
  setPolicyModelEnabled(true);

  const nnueVal = getNNUEValueModel();
  const nnuePol = getNNUEPolicyModel();
  const nnuePrev = getNNUEPreviewModel();
  const s3Val = getValueModel();
  const s3Pol = getPolicyModel();

  if (vsStage3 && nnueVal && s3Val) {
    await runArenaMatchup({
      botA: {
        label: 'Stage4_NNUE',
        mode: 'stage4_nnue',
        searchMode: useMcts ? 'mcts' : 'nash',
        mctsSims,
        nnueValueModel: nnueVal,
        nnuePolicyModel: nnuePol,
        nnuePreviewModel: nnuePrev
      },
      botB: {
        label: 'Stage3_MLP',
        mode: 'stage3_mlp',
        valueModel: s3Val,
        policyModel: s3Pol
      },
      pairs,
      depth,
      playouts,
      metaOnly
    });
    return;
  }

  if (candValuePath || candPolicyPath) {
    const isNNUECand = candValuePath.includes('nnue');
    if (isNNUECand) {
      const candV = candValuePath ? EntityNNUE.loadFromFile(candValuePath) : nnueVal;
      const candP = candPolicyPath ? EntityPolicyNet.loadFromFile(candPolicyPath) : nnuePol;
      await runArenaMatchup({
        botA: { label: 'NNUE_Candidate', mode: 'stage4_nnue', searchMode: useMcts ? 'mcts' : 'nash', mctsSims, nnueValueModel: candV, nnuePolicyModel: candP, nnuePreviewModel: nnuePrev },
        botB: { label: 'NNUE_Champion', mode: 'stage4_nnue', searchMode: useMcts ? 'mcts' : 'nash', mctsSims, nnueValueModel: nnueVal, nnuePolicyModel: nnuePol, nnuePreviewModel: nnuePrev },
        pairs,
        depth,
        playouts,
        metaOnly
      });
      return;
    }

    const candVal = candValuePath ? FeedforwardMLP.loadFromFile(candValuePath) : s3Val;
    const candPol = candPolicyPath ? FeedforwardMLP.loadFromFile(candPolicyPath) : s3Pol;
    await runArenaMatchup({
      botA: { label: 'Candidate', mode: 'stage3_mlp', valueModel: candVal, policyModel: candPol },
      botB: { label: 'Champion', mode: 'stage3_mlp', valueModel: s3Val, policyModel: s3Pol },
      pairs,
      depth,
      playouts,
      metaOnly
    });
    return;
  }

  // Default: benchmark active Champion (Stage 4 NNUE if present, else Stage 3 MLP) vs Stage 1 Heuristic
  if (nnueVal) {
    await runArenaMatchup({
      botA: {
        label: 'Stage4_NNUE',
        mode: 'stage4_nnue',
        searchMode: useMcts ? 'mcts' : 'nash',
        mctsSims,
        nnueValueModel: nnueVal,
        nnuePolicyModel: nnuePol,
        nnuePreviewModel: nnuePrev
      },
      botB: { label: 'HeuristicBot', mode: 'heuristic' },
      pairs,
      depth,
      playouts,
      metaOnly
    });
    return;
  }

  if (!s3Val && !s3Pol) {
    console.log('⚠️  No trained models found in data/models/. Run `npm run rl:imitate` or `npm run rl:loop` first.');
    process.exit(1);
  }

  await runArenaMatchup({
    botA: { label: 'Stage3_MLP', mode: 'stage3_mlp', valueModel: s3Val, policyModel: s3Pol },
    botB: { label: 'HeuristicBot', mode: 'heuristic' },
    pairs,
    depth,
    playouts,
    metaOnly
  });
}

if (process.argv[1] && process.argv[1].includes('arena')) {
  main().catch(err => {
    console.error('Arena failed:', err);
    process.exit(1);
  });
}
