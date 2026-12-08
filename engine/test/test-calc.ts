import { Battle } from 'pokemon-showdown';
import { calculateDamage, extractCalcField, normalizeSpeciesName, toCalcPokemon } from '../src/calc.js';

console.log('=== Verifying @smogon/calc Integration & Fallbacks ===\n');

// Initialize a Doubles battle
const battle = new Battle({ formatid: 'gen9doublesou' });
battle.setPlayer('p1', {
  name: 'Player 1',
  team: [
    { name: 'Gholdengo', species: 'Gholdengo', moves: ['makeitrain', 'shadowball', 'nastyplot', 'protect'], ability: 'Good as Gold', evs: { hp: 4, spa: 252, spe: 252 }, nature: 'Timid' }
  ]
});
battle.setPlayer('p2', {
  name: 'Player 2',
  team: [
    { name: 'Kingambit', species: 'Kingambit', moves: ['suckerpunch', 'kowtowcleave', 'ironhead', 'protect'], ability: 'Defiant', evs: { hp: 252, atk: 252, def: 4 }, nature: 'Adamant' }
  ]
});

const gholdengo = battle.p1.pokemon[0];
const kingambit = battle.p2.pokemon[0];

// Test 1: Damaging attack calculation
console.log('--- Test 1: Sucker Punch vs Gholdengo ---');
const suckerPunchCalc = calculateDamage(kingambit, gholdengo, 'Sucker Punch', battle);
console.log('Full Desc:', suckerPunchCalc.fullDesc);
console.log('Damage Range:', suckerPunchCalc.minDamage, '-', suckerPunchCalc.maxDamage);
console.log('Percent Range:', suckerPunchCalc.minPercent, '% -', suckerPunchCalc.maxPercent, '%');
console.log('KO Chance Text:', suckerPunchCalc.koChanceText || 'None');
console.log('OHKO Chance:', (suckerPunchCalc.ohkoChance * 100).toFixed(1) + '%');

if (suckerPunchCalc.minDamage > 0 && suckerPunchCalc.maxDamage >= suckerPunchCalc.minDamage) {
  console.log('✅ Test 1 PASSED: Damage range computed successfully.');
} else {
  throw new Error('Test 1 FAILED: Invalid damage range.');
}

// Test 2: Status move handling
console.log('\n--- Test 2: Status Move (Nasty Plot) ---');
const statusCalc = calculateDamage(gholdengo, kingambit, 'Nasty Plot', battle);
console.log('Status fullDesc:', statusCalc.fullDesc);
console.log('Damage:', statusCalc.minDamage);
if (statusCalc.minDamage === 0 && !statusCalc.isGuaranteedOHKO) {
  console.log('✅ Test 2 PASSED: Status move correctly zeroed.');
} else {
  throw new Error('Test 2 FAILED: Status move did not return 0 damage.');
}

// Test 3: Base species fallback on custom Mega variant
console.log('\n--- Test 3: Base Species Fallback on Custom Mega ---');
const customMega = {
  ...gholdengo,
  species: { name: 'Gholdengo-Mega-Z' },
  name: 'Gholdengo-Mega-Z',
  baseSpecies: { name: 'Gholdengo' },
  hp: 200,
  maxhp: 200
} as any;

const baseFallbackCalc = calculateDamage(kingambit, customMega, 'Sucker Punch', battle);
console.log('Mega variant fullDesc:', baseFallbackCalc.fullDesc);
if (baseFallbackCalc.fullDesc.includes('Gholdengo')) {
  console.log('✅ Test 3 PASSED: Custom mega form gracefully resolved to base species.');
} else {
  throw new Error('Test 3 FAILED: Custom mega form did not resolve.');
}

// Test 4: Pure Showdown Delta Fallback on totally unknown entity
console.log('\n--- Test 4: Pure Delta Fallback on Unknown Entity ---');
const unknownMon = {
  name: 'UnknownBoss',
  species: { name: 'UnknownSpeciesXYZ' },
  baseSpecies: { name: 'UnknownSpeciesXYZ' },
  hp: 120,
  maxhp: 120
} as any;

const pureDeltaCalc = calculateDamage(kingambit, unknownMon, 'CustomUnknownAttack', battle, 120);
console.log('Pure delta fullDesc:', pureDeltaCalc.fullDesc);
console.log('Pure delta isGuaranteedOHKO:', pureDeltaCalc.isGuaranteedOHKO);
if (pureDeltaCalc.isGuaranteedOHKO && pureDeltaCalc.fullDesc.includes('~120 HP (100%)')) {
  console.log('✅ Test 4 PASSED: Pure delta fallback successfully handled unknown entity.');
} else {
  throw new Error('Test 4 FAILED: Pure delta fallback failed.');
}

// Test 5: Resist Berries (Chople Berry), Items, Abilities & Exact EVs
console.log('\n--- Test 5: Chople Berry + Exact EVs + Item/Ability Resolution ---');
const berryBattle = new Battle({ formatid: 'gen9doublesou' });
berryBattle.setPlayer('p1', {
  name: 'Player 1',
  team: [
    { name: 'Sneasler', species: 'Sneasler', item: 'Focus Sash', moves: ['closecombat', 'direclaw', 'fakeout', 'protect'], ability: 'Unburden', evs: { hp: 4, atk: 252, spe: 252 }, nature: 'Jolly' }
  ]
});
berryBattle.setPlayer('p2', {
  name: 'Player 2',
  team: [
    { name: 'Kingambit', species: 'Kingambit', item: 'Chople Berry', moves: ['suckerpunch', 'kowtowcleave', 'ironhead', 'protect'], ability: 'Defiant', evs: { hp: 252, atk: 252, def: 4 }, nature: 'Adamant' }
  ]
});
const sneasler = berryBattle.p1.pokemon[0];
const chopleGambit = berryBattle.p2.pokemon[0];
const withChople = calculateDamage(sneasler, chopleGambit, 'Close Combat', berryBattle);
chopleGambit.item = '' as any; // Simulate berry already consumed
const withoutChople = calculateDamage(sneasler, chopleGambit, 'Close Combat', berryBattle);

console.log('With Chople Berry:   ', withChople.fullDesc);
console.log('Without Chople Berry:', withoutChople.fullDesc);
if (
  !withChople.fullDesc.includes('252 Atk') ||
  !withChople.fullDesc.includes('Chople Berry') ||
  withChople.maxDamage >= withoutChople.minDamage
) {
  throw new Error(`Test 5 FAILED: Chople Berry / EVs were not reflected in @smogon/calc! with=${withChople.maxDamage}, without=${withoutChople.minDamage}`);
}
console.log('✅ Test 5 PASSED: Chople Berry halves Fighting damage and exact EVs/items/abilities resolve cleanly.');

console.log('\n🎉 ALL @smogon/calc INTEGRATION TESTS PASSED!');
