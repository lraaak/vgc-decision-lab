import { Battle, Teams } from 'pokemon-showdown';
import fs from 'fs';
import { evaluateTurnNash } from '../src/nash.js';
import { getRandomLegalAction } from '../src/actions.js';

function formatPct(n: number) {
  return `${(n * 100).toFixed(1)}%`;
}

async function runNashVsNashGame() {
  console.log('=== Milestone 3: Nash-vs-Nash Full Battle Verification ===\n');

  const t1 = fs.readFileSync('data/teams/team1.txt', 'utf-8');
  const t2 = fs.readFileSync('data/teams/team2.txt', 'utf-8');

  const battle = new Battle({
    formatid: 'gen9championsvgc2026regmc',
    p1: { name: 'Player 1 (Nash)', team: Teams.pack(Teams.import(t1)) },
    p2: { name: 'Player 2 (Nash)', team: Teams.pack(Teams.import(t2)) }
  });

  // Team preview
  battle.makeChoices('team 1234', 'team 1234');
  console.log(`Battle started. Initial Turn: ${battle.turn}\n`);

  let turnTimes: number[] = [];
  let step = 0;
  const maxSteps = 60;

  while (!battle.ended && step < maxSteps) {
    step++;

    const p1Req = battle.p1.requestState;
    const p2Req = battle.p2.requestState;

    if (!p1Req && !p2Req) {
      if (battle.ended) break;
      battle.commitChoices();
      continue;
    }

    // If both need moves (normal turn), solve simultaneously with Nash
    if (p1Req === 'move' && p2Req === 'move') {
      const turnNum = battle.turn;
      const turnStart = Date.now();

      const nashResult = evaluateTurnNash(battle, { rolloutsPerCell: 1, deterministic: false });
      const elapsed = Date.now() - turnStart;
      turnTimes.push(elapsed);

      // On Turn 1, print detailed decision matrix and strategy weights
      if (turnNum === 1) {
        console.log('------------------------------------------------------------');
        console.log(`📊 TURN 1 PAYOFF MATRIX (P1 rows x P2 cols) | Game Value: ${nashResult.gameValue}`);
        console.log('------------------------------------------------------------');

        console.log('\nP1 Actions (Rows):');
        nashResult.p1Actions.forEach((a, i) => {
          console.log(`  Row ${i + 1} [Prob: ${formatPct(a.prob).padStart(6)}]: ${a.label}`);
        });

        console.log('\nP2 Actions (Cols):');
        nashResult.p2Actions.forEach((a, j) => {
          console.log(`  Col ${j + 1} [Prob: ${formatPct(a.prob).padStart(6)}]: ${a.label}`);
        });

        console.log('\nPayoff Matrix (8x8):');
        nashResult.payoffMatrix.forEach((row, i) => {
          const rowStr = row.map(v => v.toFixed(3).padStart(7)).join(' ');
          console.log(`  R${i + 1}: [ ${rowStr} ]`);
        });

        console.log(`\nChosen Choices for Turn 1:`);
        console.log(`  P1 chose Row ${nashResult.chosenP1Index + 1}: ${nashResult.chosenP1Action.label}`);
        console.log(`  P2 chose Col ${nashResult.chosenP2Index + 1}: ${nashResult.chosenP2Action.label}`);
        console.log(`  Turn Grade: ${nashResult.grade} | EV Loss: ${nashResult.evLoss.toFixed(4)}`);
        console.log(`  Punishing Counter: Col ${nashResult.bestCounterIndex + 1} ("${nashResult.bestCounterLabel}")`);
        console.log(`  Turn 1 Computation Time: ${elapsed} ms`);

        // Check calc descs in cells
        const sampleCalcs = nashResult.cellSummaries.flat().flatMap(c => c.calcDescs || []);
        if (sampleCalcs.length > 0) {
          console.log(`  Sample @smogon/calc Line: "${sampleCalcs[0]}"`);
        }
        console.log('------------------------------------------------------------\n');

        if (!nashResult.grade || typeof nashResult.evLoss !== 'number' || !nashResult.bestCounterLabel) {
          throw new Error('Turn grading fields missing from NashTurnResult!');
        }
      } else {
        console.log(`Turn ${turnNum}: Evaluated in ${elapsed} ms. P1: "${nashResult.chosenP1Action.label}" vs P2: "${nashResult.chosenP2Action.label}"`);
      }

      battle.choose('p1', nashResult.chosenP1Action.id);
      battle.choose('p2', nashResult.chosenP2Action.id);
      continue;
    }

    // Force switches or single-side choices
    if (p1Req) {
      const choice = getRandomLegalAction(battle, 'p1');
      battle.choose('p1', choice);
    }
    if (p2Req) {
      const choice = getRandomLegalAction(battle, 'p2');
      battle.choose('p2', choice);
    }
  }

  const avgTime = turnTimes.length > 0 ? (turnTimes.reduce((a, b) => a + b, 0) / turnTimes.length).toFixed(1) : 0;
  const maxTime = turnTimes.length > 0 ? Math.max(...turnTimes) : 0;

  console.log('\n============================================================');
  console.log(`🏆 MATCH FINISHED: Winner = ${battle.winner || 'Tie'} in ${battle.turn} turns.`);
  console.log(`⚡ Performance Summary:`);
  console.log(`  Turns evaluated: ${turnTimes.length}`);
  console.log(`  Average turn time: ${avgTime} ms (Target: < 5000 ms)`);
  console.log(`  Maximum turn time: ${maxTime} ms`);
  console.log('============================================================');

  if (Number(avgTime) >= 5000) {
    console.error('❌ FAILED: Average turn time exceeded 5 seconds');
    process.exit(1);
  } else {
    console.log('✅ Milestone 3 verification successful.');
  }
}

runNashVsNashGame().catch(err => {
  console.error('Test failed with error:', err);
  process.exit(1);
});
