import { Battle } from 'pokemon-showdown';
import { getRandomLegalAction } from './actions.js';
import { evaluateTurnNash, chooseBestForcedSwitch } from './nash.js';
import { MatchLogger, captureBoardState } from './logger.js';

export interface BattleOptions {
  formatId?: string;
  p1Name?: string;
  p2Name?: string;
  p1Order?: string;
  p2Order?: string;
  seed?: number[];
  maxTurns?: number;
  logLevel?: 'none' | 'brief' | 'verbose';
  aiMode?: 'nash' | 'random';
  deterministic?: boolean;
  rolloutsPerCell?: number;
  depth?: number;
  logger?: MatchLogger;
  chooseP1?: (battle: Battle) => Promise<string> | string;
  chooseP2?: (battle: Battle) => Promise<string> | string;
}

export interface BattleResult {
  winner: 'p1' | 'p2' | 'tie';
  turns: number;
  battle: Battle;
  logger?: MatchLogger;
}

/**
 * Creates and initializes a fresh Pokémon Showdown Battle instance.
 */
export function createBattle(p1Packed: string, p2Packed: string, options: BattleOptions = {}): Battle {
  const formatid = options.formatId || 'gen9championsvgc2026regmc';
  const battleOptions: any = {
    formatid,
    p1: {
      name: options.p1Name || 'Player 1',
      team: p1Packed
    },
    p2: {
      name: options.p2Name || 'Player 2',
      team: p2Packed
    }
  };

  if (options.seed) {
    battleOptions.seed = options.seed;
  }

  return new Battle(battleOptions);
}

/**
 * Clones a battle state using Showdown's native toJSON / fromJSON serialization.
 * Guarantees mid-turn state exploration without mutating the parent battle or sharing log buffers.
 */
export function cloneBattle(battle: Battle): Battle {
  const serialized = JSON.parse(JSON.stringify(battle.toJSON()));
  const clone = Battle.fromJSON(serialized);
  clone.log = [...battle.log];
  clone.sentLogPos = clone.log.length;
  return clone;
}

/**
 * Runs a full battle to completion between two teams.
 */
export async function runBattle(
  p1Packed: string,
  p2Packed: string,
  options: BattleOptions = {}
): Promise<BattleResult> {
  const battle = createBattle(p1Packed, p2Packed, options);
  const maxTurns = options.maxTurns || 100;
  const logLevel = options.logLevel || 'brief';
  const aiMode = options.aiMode || 'nash';
  const logger = options.logger;

  let stepCount = 0;
  const maxSteps = maxTurns * 3;

  while (!battle.ended && stepCount < maxSteps) {
    stepCount++;

    const p1Req = battle.p1.requestState;
    const p2Req = battle.p2.requestState;

    if (!p1Req && !p2Req) {
      if (battle.ended) break;
      battle.commitChoices();
      continue;
    }

    // 1. Team Preview Phase
    if (battle.p1.activeRequest?.teamPreview || battle.p2.activeRequest?.teamPreview) {
      const p1Bring = options.p1Order || '1234';
      const p2Bring = options.p2Order || '1234';
      battle.makeChoices(`team ${p1Bring}`, `team ${p2Bring}`);
      continue;
    }

    // 2. Normal Simultaneous Move Turn with Nash Solver
    if (aiMode === 'nash' && p1Req === 'move' && p2Req === 'move') {
      const boardBefore = captureBoardState(battle);
      const turnNum = battle.turn;

      const nashResult = evaluateTurnNash(battle, {
        kActions: 8,
        rolloutsPerCell: options.rolloutsPerCell || 3,
        depth: options.depth ?? 2,
        deterministic: options.deterministic || false
      });

      if (logger) {
        logger.addTurn({
          turn: turnNum,
          gameValue: nashResult.gameValue,
          grade: nashResult.grade,
          evLoss: nashResult.evLoss,
          bestCounterIndex: nashResult.bestCounterIndex,
          bestCounterLabel: nashResult.bestCounterLabel,
          boardBefore,
          p1Actions: nashResult.p1Actions,
          p2Actions: nashResult.p2Actions,
          payoffMatrix: nashResult.payoffMatrix,
          cellSummaries: nashResult.cellSummaries,
          chosenP1Index: nashResult.chosenP1Index,
          chosenP2Index: nashResult.chosenP2Index
        });
      }

      if (logLevel === 'verbose') {
        console.log(`[Turn ${turnNum}] Nash Solved: P1="${nashResult.chosenP1Action.label}" vs P2="${nashResult.chosenP2Action.label}" (Val: ${nashResult.gameValue})`);
      }

      battle.choose('p1', nashResult.chosenP1Action.id);
      battle.choose('p2', nashResult.chosenP2Action.id);
      continue;
    }

    // 3. Fallback or Smart Forced Switch turns (Tier 1)
    if (p1Req) {
      let choice1: string;
      if (options.chooseP1) {
        choice1 = await options.chooseP1(battle);
      } else if (aiMode === 'nash' && p1Req === 'switch') {
        choice1 = chooseBestForcedSwitch(battle, 'p1');
      } else {
        choice1 = getRandomLegalAction(battle, 'p1');
      }

      const ok1 = battle.choose('p1', choice1);
      if (!ok1) {
        battle.p1.autoChoose();
      }
    }

    if (p2Req) {
      let choice2: string;
      if (options.chooseP2) {
        choice2 = await options.chooseP2(battle);
      } else if (aiMode === 'nash' && p2Req === 'switch') {
        choice2 = chooseBestForcedSwitch(battle, 'p2');
      } else {
        choice2 = getRandomLegalAction(battle, 'p2');
      }

      const ok2 = battle.choose('p2', choice2);
      if (!ok2) {
        battle.p2.autoChoose();
      }
    }
  }

  let winner: 'p1' | 'p2' | 'tie' = 'tie';
  if (battle.winner === battle.p1.name) winner = 'p1';
  else if (battle.winner === battle.p2.name) winner = 'p2';

  if (logger) {
    logger.finalize(winner, battle.turn, battle);
  }

  if (logLevel !== 'none') {
    console.log(`[Battle Ended] Winner: ${winner.toUpperCase()} (${battle.winner || 'Tie'}) in ${battle.turn} turns.`);
  }

  return {
    winner,
    turns: battle.turn,
    battle,
    logger
  };
}
