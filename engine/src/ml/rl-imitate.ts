import { runStage4Training } from './rl-train.js';

/**
 * Pre-trains the Stage 4 Seed Champion (nnue_value.json + nnue_preview.json)
 * via Behavioral Cloning & Outcome Imitation on all scraped 1600-1892 Elo Showdown replays!
 */
async function main() {
  console.log('=== Stage 4 — 1850-Elo Showdown Replay Behavioral Cloning Pre-Trainer ===\n');
  await runStage4Training({
    epochs: 32,
    lr: 0.0022,
    forceFresh: true,
    includeReplayValue: true,
    heuristicWeight: 0.35
  });
  console.log('\n🎉 Seed Champion initialized from real Showdown replays! Next: run `npm run rl:loop` for AlphaZero PUCT-MCTS self-play RL.');
}

if (process.argv[1] && process.argv[1].includes('rl-imitate')) {
  main().catch(err => {
    console.error('Replay imitation failed:', err);
    process.exit(1);
  });
}
