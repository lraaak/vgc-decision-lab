import path from 'path';
import { loadAndPackTeam } from './pokepaste.js';
import { runBattle } from './simulator.js';
import { MatchLogger } from './logger.js';

interface CliArgs {
  p1: string;
  p2: string;
  format: string;
  p1Order: string;
  p2Order: string;
  verbose: boolean;
  games: number;
  out?: string;
  deterministic: boolean;
  ai: 'nash' | 'random';
}

function parseArgs(args: string[]): CliArgs {
  const result: CliArgs = {
    p1: 'data/teams/team1.txt',
    p2: 'data/teams/team2.txt',
    format: 'gen9championsvgc2026regmc',
    p1Order: '1234',
    p2Order: '1234',
    verbose: false,
    games: 1,
    deterministic: false,
    ai: 'nash'
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--p1' && i + 1 < args.length) {
      result.p1 = args[++i];
    } else if (arg === '--p2' && i + 1 < args.length) {
      result.p2 = args[++i];
    } else if (arg === '--format' && i + 1 < args.length) {
      result.format = args[++i];
    } else if (arg === '--p1-order' && i + 1 < args.length) {
      result.p1Order = args[++i];
    } else if (arg === '--p2-order' && i + 1 < args.length) {
      result.p2Order = args[++i];
    } else if (arg === '--verbose') {
      result.verbose = true;
    } else if (arg === '--games' && i + 1 < args.length) {
      result.games = parseInt(args[++i], 10) || 1;
    } else if (arg === '--out' && i + 1 < args.length) {
      result.out = args[++i];
    } else if (arg === '--deterministic') {
      result.deterministic = true;
    } else if (arg === '--ai' && i + 1 < args.length) {
      const mode = args[++i].toLowerCase();
      if (mode === 'nash' || mode === 'random') {
        result.ai = mode;
      }
    }
  }

  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  console.log('=== VGC Decision Lab Matchup Simulator ===');
  console.log(`Format:        ${args.format}`);
  console.log(`P1 Team:       ${args.p1}`);
  console.log(`P2 Team:       ${args.p2}`);
  console.log(`P1 Order:      ${args.p1Order}`);
  console.log(`P2 Order:      ${args.p2Order}`);
  console.log(`AI Engine:     ${args.ai.toUpperCase()}`);
  console.log(`Deterministic: ${args.deterministic}`);
  console.log(`Games:         ${args.games}`);
  if (args.out) console.log(`Output Log:    ${args.out}`);
  console.log('-----------------------------------------');

  const p1Data = await loadAndPackTeam(args.p1);
  const p2Data = await loadAndPackTeam(args.p2);

  const p1BaseName = path.basename(args.p1, path.extname(args.p1));
  const p2BaseName = path.basename(args.p2, path.extname(args.p2));

  // Single Match Mode
  if (args.games === 1) {
    const logger = args.out ? new MatchLogger({
      format: args.format,
      p1TeamName: p1BaseName,
      p2TeamName: p2BaseName
    }) : undefined;

    console.log('Running match simulation...\n');
    const start = Date.now();
    const result = await runBattle(p1Data.packed, p2Data.packed, {
      formatId: args.format,
      p1Name: p1BaseName,
      p2Name: p2BaseName,
      p1Order: args.p1Order,
      p2Order: args.p2Order,
      logLevel: args.verbose ? 'verbose' : 'brief',
      aiMode: args.ai,
      deterministic: args.deterministic,
      logger
    });
    const duration = ((Date.now() - start) / 1000).toFixed(2);

    if (logger && args.out) {
      logger.saveToFile(args.out);
    }

    console.log('\n=========================================');
    console.log(`Result:   Winner = ${result.winner.toUpperCase()} in ${result.turns} turns (${duration}s)`);
    console.log('=========================================');
    return;
  }

  // Batch Mode (args.games > 1)
  console.log(`Running batch of ${args.games} games...\n`);
  const batchStart = Date.now();
  let p1Wins = 0;
  let p2Wins = 0;
  let ties = 0;
  let totalTurns = 0;

  for (let g = 1; g <= args.games; g++) {
    const gameStart = Date.now();
    const result = await runBattle(p1Data.packed, p2Data.packed, {
      formatId: args.format,
      p1Name: p1BaseName,
      p2Name: p2BaseName,
      p1Order: args.p1Order,
      p2Order: args.p2Order,
      logLevel: 'none',
      aiMode: args.ai,
      deterministic: args.deterministic
    });
    const gameElapsed = Date.now() - gameStart;

    if (result.winner === 'p1') p1Wins++;
    else if (result.winner === 'p2') p2Wins++;
    else ties++;

    totalTurns += result.turns;

    console.log(`  Game ${g.toString().padStart(2, ' ')}/${args.games}: Winner = ${result.winner.toUpperCase().padEnd(4, ' ')} (${result.turns} turns, ${gameElapsed}ms)`);
  }

  const batchDuration = ((Date.now() - batchStart) / 1000).toFixed(2);
  const p1WinRate = ((p1Wins / args.games) * 100).toFixed(1);
  const p2WinRate = ((p2Wins / args.games) * 100).toFixed(1);
  const avgTurns = (totalTurns / args.games).toFixed(1);

  console.log('\n=========================================');
  console.log(`BATCH SUMMARY (${args.games} games in ${batchDuration}s)`);
  console.log(`  ${p1BaseName} (P1): ${p1Wins} wins (${p1WinRate}%)`);
  console.log(`  ${p2BaseName} (P2): ${p2Wins} wins (${p2WinRate}%)`);
  if (ties > 0) console.log(`  Ties:            ${ties}`);
  console.log(`  Average Turns:   ${avgTurns}`);
  console.log('=========================================');
}

main().catch(err => {
  console.error('Simulation error:', err);
  process.exit(1);
});
