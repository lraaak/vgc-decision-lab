import { Battle, Dex } from 'pokemon-showdown';
import { createBattle } from '../src/simulator.js';
import { loadAndPackTeam } from '../src/pokepaste.js';
import {
  analyzePokemonStatDrops,
  canScoreSafeKill,
  isThreatenedByFasterOrPriorityKO,
  generateLegalJointActions,
  pruneJointActions
} from '../src/actions.js';

async function runTests() {
  console.log('=== Verifying Stat Drop Resetting & Trap Kill Avoidance ===\n');

  const t1 = await loadAndPackTeam('data/teams/team1.txt');
  const t2 = await loadAndPackTeam('data/teams/team2.txt');

  // -------------------------------------------------------------
  // Test 1: Stat Drop Detection & Reset Priority via Switching
  // -------------------------------------------------------------
  console.log('--- Test 1: Stat Drop Reset via Switching ---');
  const battle1 = createBattle(t1.packed, t2.packed);
  battle1.makeChoices('team 1234', 'team 1234');

  const gholdengo1 = battle1.p1.active[0];
  // Apply -2 SpA to Gholdengo (as if from Make It Rain)
  gholdengo1.boosts.spa = -2;

  const dropAnalysis = analyzePokemonStatDrops(gholdengo1);
  console.log('Gholdengo stat drop analysis:', dropAnalysis);
  if (!dropAnalysis.hasDrops || dropAnalysis.offensiveDrop !== 2) {
    throw new Error('Failed to correctly detect Gholdengo -2 SpA drop.');
  }

  const p1Acts1 = generateLegalJointActions(battle1, 'p1');
  const pruned1 = pruneJointActions(battle1, 'p1', p1Acts1, 8);
  console.log('Top pruned actions with -2 SpA:');
  pruned1.slice(0, 4).forEach((a, i) => console.log(`  ${i + 1}. ${a.label} (Score: ${a.score})`));

  const hasSlot0Switch = pruned1.some(a => a.slotActions[0]?.type === 'switch');
  if (!hasSlot0Switch) {
    throw new Error('Pruned actions did NOT include a switch for slot 0 (Gholdengo) to reset stat drops!');
  }
  console.log('✅ Test 1 PASSED: Stat drop detected and slot 0 switch prioritized.\n');

  // -------------------------------------------------------------
  // Test 2: Trap Kill Avoidance (Priority / Sucker Punch Outspeeds)
  // -------------------------------------------------------------
  console.log('--- Test 2: Trap Kill Avoidance (Sucker Punch / Priority Threat) ---');
  const battle2 = createBattle(t1.packed, t2.packed);
  battle2.makeChoices('team 1234', 'team 1234');

  const gholdengo2 = battle2.p1.active[0];
  const foe2 = battle2.p2.active[0]; // Baxcalibur

  // Opponent has low HP (so Shadow Ball WOULD kill it if landed)
  foe2.hp = 20;

  // Give foe Sucker Punch (priority +1)
  foe2.moveSlots = [
    { id: 'suckerpunch', move: 'Sucker Punch', pp: 8, maxpp: 8, target: 'normal', disabled: false, disabledSource: '', used: false },
    { id: 'glaiverush', move: 'Glaive Rush', pp: 8, maxpp: 8, target: 'normal', disabled: false, disabledSource: '', used: false },
    { id: 'protect', move: 'Protect', pp: 8, maxpp: 8, target: 'self', disabled: false, disabledSource: '', used: false }
  ];

  // Gholdengo has 40 HP (in lethal KO range of Dark Sucker Punch)
  gholdengo2.hp = 40;

  const trapKillCheck = canScoreSafeKill(battle2, 'p1', 0, 'shadowball', 1);
  console.log('Trap Kill check on Shadow Ball into Sucker Punch:', trapKillCheck);

  if (!trapKillCheck.canKill || !trapKillCheck.isTrap) {
    throw new Error('Failed to flag attack into lethal Sucker Punch as a trap kill!');
  }

  const p1Acts2 = generateLegalJointActions(battle2, 'p1');
  const pruned2 = pruneJointActions(battle2, 'p1', p1Acts2, 8);
  console.log('Top actions when facing lethal priority:');
  pruned2.slice(0, 4).forEach((a, i) => console.log(`  ${i + 1}. ${a.label} (Score: ${a.score})`));

  // The suicidal Shadow Ball targeting Baxcalibur should NOT be top priority
  const topAction = pruned2[0];
  if (topAction.slotActions[0]?.moveId === 'shadowball') {
    throw new Error('Bot erroneously prioritized suicidal Shadow Ball into Sucker Punch!');
  }
  console.log('✅ Test 2 PASSED: Sucker Punch lethal trap detected and suicidal attack penalized.\n');

  // -------------------------------------------------------------
  // Test 3: Safe Impactful Kill is Prioritized over Switching
  // -------------------------------------------------------------
  console.log('--- Test 3: Safe Impactful Kill Prioritized ---');
  const battle3 = createBattle(t1.packed, t2.packed);
  battle3.makeChoices('team 1234', 'team 1234');

  const gholdengo3 = battle3.p1.active[0];
  const foe3 = battle3.p2.active[0];

  // Gholdengo has -1 SpA drop, BUT healthy 189 HP
  gholdengo3.boosts.spa = -1;
  gholdengo3.hp = 189;

  // Foe has low HP (15 HP) and no priority moves
  foe3.hp = 15;
  foe3.moveSlots = [
    { id: 'glaiverush', move: 'Glaive Rush', pp: 8, maxpp: 8, target: 'normal', disabled: false, disabledSource: '', used: false },
    { id: 'protect', move: 'Protect', pp: 8, maxpp: 8, target: 'self', disabled: false, disabledSource: '', used: false }
  ];

  // Other opposing slot is fainted so there is no cross-field lethal priority
  if (battle3.p2.active[1]) {
    battle3.p2.active[1].fainted = true;
    battle3.p2.active[1].hp = 0;
  }

  const safeKillCheck = canScoreSafeKill(battle3, 'p1', 0, 'shadowball', 1);
  console.log('Safe Kill check on Shadow Ball vs slower foe:', safeKillCheck);

  if (!safeKillCheck.canKill || safeKillCheck.isTrap) {
    throw new Error('Safe kill was incorrectly flagged or rejected!');
  }

  console.log('✅ Test 3 PASSED: Safe impactful kill confirmed.\n');
  console.log('🎉 All Stat Drop & Priority Trap tests passed successfully!');
}

runTests().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
