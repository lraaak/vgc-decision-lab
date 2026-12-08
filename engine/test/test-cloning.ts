import { Battle, Teams } from 'pokemon-showdown';
import fs from 'fs';
import { generateLegalJointActions, pruneJointActions } from '../src/actions.js';
import { cloneBattle } from '../src/simulator.js';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
}

async function runCloningVerification() {
  console.log('=== Milestone 2: State Cloning & Joint Action Pruner Verification ===\n');

  // 1. Load teams and initialize Turn 1
  const t1 = fs.readFileSync('data/teams/team1.txt', 'utf-8');
  const t2 = fs.readFileSync('data/teams/team2.txt', 'utf-8');

  const parentBattle = new Battle({
    formatid: 'gen9championsvgc2026regmc',
    p1: { name: 'Player 1', team: Teams.pack(Teams.import(t1)) },
    p2: { name: 'Player 2', team: Teams.pack(Teams.import(t2)) }
  });

  // Advance past team preview
  parentBattle.makeChoices('team 1234', 'team 1234');
  assert(parentBattle.turn === 1, `Parent battle should be at turn 1, got ${parentBattle.turn}`);

  // 2. Enumerate and prune top 8 joint actions
  console.log('--- Step 1: Legal Joint Actions & Top-8 Pruner ---');
  const p1Legal = generateLegalJointActions(parentBattle, 'p1');
  const p2Legal = generateLegalJointActions(parentBattle, 'p2');
  console.log(`P1 legal joint actions: ${p1Legal.length}`);
  console.log(`P2 legal joint actions: ${p2Legal.length}`);

  const p1Top8 = pruneJointActions(parentBattle, 'p1', p1Legal, 8);
  const p2Top8 = pruneJointActions(parentBattle, 'p2', p2Legal, 8);

  console.log('\nP1 Top 8 Candidate Actions:');
  p1Top8.forEach((act, idx) => {
    console.log(`  ${idx + 1}. [${act.id}] "${act.label}" (Score: ${act.score})`);
  });

  console.log('\nP2 Top 8 Candidate Actions:');
  p2Top8.forEach((act, idx) => {
    console.log(`  ${idx + 1}. [${act.id}] "${act.label}" (Score: ${act.score})`);
  });

  assert(p1Top8.length === 8, `P1 should have 8 pruned actions, got ${p1Top8.length}`);
  assert(p2Top8.length === 8, `P2 should have 8 pruned actions, got ${p2Top8.length}`);

  // 3. Capture parent snapshot before any cloning or simulation
  console.log('\n--- Step 2: Parent State Snapshot & Cloned Branching ---');
  const snapshotJsonStr = JSON.stringify(parentBattle.toJSON());
  const p1HpBefore = parentBattle.p1.active.map((p: any) => p ? p.hp : 0);
  const p2HpBefore = parentBattle.p2.active.map((p: any) => p ? p.hp : 0);
  const weatherBefore = parentBattle.field.weather;
  const turnBefore = parentBattle.turn;
  const logLenBefore = parentBattle.log.length;

  console.log(`Parent state snapshot taken:`);
  console.log(`  Turn: ${turnBefore}, Weather: ${weatherBefore || 'none'}, Log length: ${logLenBefore}`);
  console.log(`  P1 Active HP: [${p1HpBefore.join(', ')}]`);
  console.log(`  P2 Active HP: [${p2HpBefore.join(', ')}]`);

  // 4. Branch clones across all 8x8 = 64 cells and advance each clone 1 turn
  console.log('\nBranching 64 matrix cells via cloneBattle()...');
  let validCellSimulations = 0;

  for (let i = 0; i < p1Top8.length; i++) {
    for (let j = 0; j < p2Top8.length; j++) {
      const a1 = p1Top8[i];
      const a2 = p2Top8[j];

      const clone = cloneBattle(parentBattle);
      assert(clone.turn === 1, `Clone must start at turn 1`);

      // Execute choices on clone
      const ok1 = clone.choose('p1', a1.id);
      const ok2 = clone.choose('p2', a2.id);

      assert(ok1, `Clone P1 choice "${a1.id}" must be accepted`);
      assert(ok2, `Clone P2 choice "${a2.id}" must be accepted`);

      // After committing choices, clone should advance or have a forceSwitch or end
      const progressed = clone.turn === 2 || clone.p1.requestState === 'switch' || clone.p2.requestState === 'switch' || clone.ended;
      assert(progressed, `Clone should progress turn, enter forceSwitch, or end. Got turn=${clone.turn}, p1Req=${clone.p1.requestState}, p2Req=${clone.p2.requestState}`);
      validCellSimulations++;
    }
  }

  console.log(`Successfully simulated ${validCellSimulations} / 64 independent cell rollouts.`);

  // 5. Verify parent battle remains 100% untouched
  console.log('\n--- Step 3: Verifying Parent Immutability ---');
  const currentParentJsonStr = JSON.stringify(parentBattle.toJSON());
  const p1HpAfter = parentBattle.p1.active.map((p: any) => p ? p.hp : 0);
  const p2HpAfter = parentBattle.p2.active.map((p: any) => p ? p.hp : 0);
  const weatherAfter = parentBattle.field.weather;
  const turnAfter = parentBattle.turn;
  const logLenAfter = parentBattle.log.length;

  assert(turnAfter === turnBefore, `Parent turn mutated! Expected ${turnBefore}, got ${turnAfter}`);
  assert(weatherAfter === weatherBefore, `Parent weather mutated! Expected ${weatherBefore}, got ${weatherAfter}`);
  assert(logLenAfter === logLenBefore, `Parent log length mutated! Expected ${logLenBefore}, got ${logLenAfter}`);
  assert(
    p1HpAfter.every((hp: number, idx: number) => hp === p1HpBefore[idx]),
    `Parent P1 HP mutated! Expected [${p1HpBefore}], got [${p1HpAfter}]`
  );
  assert(
    p2HpAfter.every((hp: number, idx: number) => hp === p2HpBefore[idx]),
    `Parent P2 HP mutated! Expected [${p2HpBefore}], got [${p2HpAfter}]`
  );
  assert(
    currentParentJsonStr === snapshotJsonStr,
    `Parent battle JSON representation changed after running 64 clone simulations!`
  );

  console.log('✅ Parent state immutability check PASSED: Original battle is 100% untouched!');
  console.log('✅ Milestone 2 verification successful.\n');
}

runCloningVerification().catch(err => {
  console.error('Test failed with error:', err);
  process.exit(1);
});
