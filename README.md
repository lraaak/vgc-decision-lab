# VGC Decision Lab

**Simultaneous-Move Game-Theory Solver, AlphaZero PUCT-MCTS RL Engine & Interactive Decision Visualizer** for competitive Pokémon VGC Doubles (**Gen 9 Champions VGC 2026 Regulation M-C**).

Built in **~20,600 lines of pure TypeScript & React** — zero Python/PyTorch dependencies — combining **Linear Programming Nash Equilibria**, **Stockfish-style Sparse Entity-NNUE** neural networks, **Simultaneous PUCT-MCTS** self-play reinforcement learning, exact **`@smogon/calc`** damage modeling, and an interactive **6v6 Team Preview + Turn-by-Turn Decision Visualizer**.

---

## Why This Problem Is Hard

Unlike chess or Go, competitive Pokémon VGC Doubles is a:
- **Simultaneous-move game:** Both players lock in 2 Pokémon actions at the exact same time (`~50–70` legal joint actions per side → `~3,500+` combinations per turn), making standard minimax insufficient.
- **Stochastic & imperfect-information game:** Damage rolls (`85%–100%`), secondary effects, crits, and hidden back-2 Pokémon at Team Preview require mixed strategies and multi-world averaging.
- **High-dimensional entity space:** Exact species, items (e.g. Chople Berry, Focus Sash, Mega Stones), abilities (Intimidate, Psychic Surge, Drought), speed tiers, and 66-SP stat spreads completely flip tactical outcomes.

---

## Architecture

```mermaid
flowchart LR
    A["Pokepaste / 6v6 Teams"] --> B["Neural 6v6 Team Preview<br/>(EntityPolicyNet · 90 Plans)"]
    A --> C["Showdown Battle Engine<br/>(Isolated State Cloning)"]
    C --> D["Joint Action Pruner<br/>+ @smogon/calc Damage"]
    D --> E["Simultaneous Solver<br/>Nash LP Matrix + PUCT-MCTS"]
    F["Entity-NNUE Value Net<br/>(2048 Sparse + 48 Dense)"] --> E
    G["EntityPolicyNet<br/>(Listwise Softmax CE)"] --> E
    H["602 High-Elo Replays<br/>+ 2,000+ MCTS Self-Play"] --> F
    H --> G
    H --> B
    E --> I["React + Vite Visualizer<br/>Heatmap · Live Tracker · Preview"]
```

---

## Key Technical Highlights

### 1. Simultaneous-Move Nash LP Solver & Multi-Turn Search
- Clones live `pokemon-showdown` battle states via isolated JSON snapshots (`battle.toJSON()` / `Battle.fromJSON()`) to branch 64+ turn outcomes without mutating the parent game.
- Solves the resulting 8×8 zero-sum payoff matrix via **Linear Programming** (`javascript-lp-solver`) to compute exact mixed Nash equilibria, EV loss, and opponent playstyle exploits (`Pro/Nash`, `Aggressive`, `Safe/Pivot`, `Greedy/Setup`).
- Supports **Fast** (Depth-2 beam), **Deep** (Depth-2 + Policy Playouts + 3-world hidden back-2 averaging), and **Ultra** (Depth-3 beam + 2-turn playouts + Simultaneous PUCT-MCTS foresight).

### 2. Pure-TypeScript Stockfish-Style Sparse Entity-NNUE & AlphaZero RL
- **Entity-NNUE Value Network (`engine/src/ml/nnue.ts`):** `2048 sparse → 128 ReLU ⊕ 48 dense → 64 ReLU → 64 ReLU → 1 tanh` with sparse-touched AdamW, cosine LR decay, and 3-epoch linear warmup.
- **Exact Zero-Sum Symmetry:** Partitioned sparse hashing (`[0..959]` P1, `[960..1919]` exact P2 mirror, `[1920..2047]` symmetric field) guarantees `mirror(mirror(x)) === x` and antisymmetric evaluation `(V(s) - V(mirror(s))) / 2`.
- **Listwise Softmax Policy Networks (`engine/src/ml/policy-net.ts`):** Trained with true AlphaZero cross-entropy over full legal candidate groups (`nnue_policy.json` for turn actions and `nnue_preview.json` for 6v6 Team Preview).
- **Anti-Drift RL Loop (`engine/src/ml/rl-loop.ts`):** Multi-core Simultaneous PUCT-MCTS self-play (`rl-selfplay.ts`) anchored with real 1600–1892 Elo Showdown replays and gated by side-swapped Meta Arena benchmarks (`>= 55%` vs Champion and `>= 52.5%` vs Heuristic) with atomic `.tmp → rename` model promotion.

### 3. Neural 6v6 Team Preview ("Best 4 to Bring")
- Enumerates all $\binom{6}{4}\binom{4}{2} = 90$ possible `(2 Leads + 2 Back)` bring plans against the opponent's full 6-Pokémon team in **`< 200 ms`**.
- Trained on **601 real high-Elo Showdown 6v6 matchups + 4,096 RL self-play outcomes**, ranking Top-3 recommended brings (with 1-click **Apply Bring**) and predicting the opponent's Top-3 most likely leads.

### 4. Interactive React + Vite Decision Visualizer
- **6v6 Team Preview Card:** Instant Top-3 bring plans + predicted opponent leads.
- **8×8 Payoff Heatmap & Cell Inspector:** Inspect exact `@smogon/calc` damage lines, KOs, and Nash probabilities for every joint turn outcome.
- **Live Match Tracker:** Track HP, status, stat boosts, Mega evolutions, weather/terrain/Tailwind/Trick Room turn-by-turn with Undo/Step support.
- **In-App Pokepaste Uploader:** Paste any Reg M-C team (supports Gen 9 Champions 66-SP spreads) and immediately re-evaluate.

---

## Verified Benchmarks & Test Results

| Component | Verified Result | Notes |
| :--- | :--- | :--- |
| **Entity-NNUE Value Network** | **`89.7%` Val Sign Acc** (`0.0639` Huber) | Trained on **40,730** 2×-mirrored states (`4,823` replays + `15,542` MCTS turns) |
| **Action Policy Network** | **`40.6%` Top-1 · `70.5%` Top-3** | Trained on **30,754** Simultaneous PUCT-MCTS decision groups |
| **6v6 Team Preview Network** | **`56.2%` Top-1 · `75.9%` Top-3** | Across **90** possible brings (random = `1.1%` / `3.3%`) · **`188 ms`** latency |
| **Gradient Verification** | **`5.09e-11` (NNUE) · `9.65e-12` (Policy)** | Analytical vs numerical finite-difference check on sparse + dense weights |
| **Multi-Core MCTS Self-Play** | **`~0.85 games/sec`** (8 workers, 48 sims) | Pure Node.js child-process workers; zero Python IPC overhead |
| **Automated Test Suite** | **6 / 6 Suites Passing** | Cloning immutability, Nash LP, tactics, mechanics, `@smogon/calc`, ML pipeline |

---

## Screenshots / Demo

> *Add 2–3 screenshots or a 30-second GIF of the 6v6 Team Preview card, 8×8 Payoff Heatmap, and Live Match Tracker here before sharing your portfolio link!*

---

## Setup & Quickstart

### Prerequisites
- Node.js 22+
- Local `pokemon-showdown` checkout (referenced via `"pokemon-showdown": "file:./pokemon-showdown"`)

### 1. Clone & Install
```bash
git clone https://github.com/lraaak/vgc-decision-lab.git
cd vgc-decision-lab

# Clone & build Pokémon Showdown locally
git clone --depth 1 https://github.com/smogon/pokemon-showdown.git
cd pokemon-showdown && npm install && npm run build && cd ..

# Install root engine & web frontend dependencies
npm install
cd web && npm install && cd ..
```

### 2. Launch the Interactive Visualizer
```bash
npm run web:dev
```
Open **`http://localhost:3000`** — the pre-trained Stage 4 Champion models (`nnue_value.json`, `nnue_policy.json`, `nnue_preview.json`) load automatically.

### 3. Run the Automated Test Suite
```bash
npm test
```
Runs all 6 suites (`test:clone`, `test:nash`, `test:tactics`, `test:mechanics`, `test:calc`, `test:ml`).

### 4. Train / Benchmark Locally (AlphaZero RL Pipeline)
```bash
# Scrape & parse high-Elo Reg M-C Showdown replays
npm run ml:scrape
npm run ml:parse

# Pre-train Stage 4 Seed Champion from replays
npm run rl:imitate

# Run multi-core Simultaneous PUCT-MCTS RL loop with Champion Arena gating
npm run rl:loop -- --iterations 10 --games 200 --sims 64 --workers 8 --arenaGames 40

# Benchmark Stage 4 Entity-NNUE vs Heuristic or Stage 3 MLP in Meta Arena
npm run ml:arena -- --games 40 --depth 1
npm run ml:arena -- --games 20 --mcts --sims 64
```

---

## Project Structure

```text
├── engine/
│   ├── src/
│   │   ├── pokepaste.ts          # Pokepaste parser + Gen 9 Champions 66-SP auto-conversion
│   │   ├── calc.ts               # Exact @smogon/calc wrapper (berries, items, abilities, EVs)
│   │   ├── actions.ts            # Doubles + Mega joint action enumerator & policy-boosted pruner
│   │   ├── simulator.ts          # Isolated Showdown battle cloning & match runner
│   │   ├── evaluator.ts          # Unleashed Entity-NNUE + tactical heuristic evaluator
│   │   ├── nash.ts               # 8×8 payoff matrix builder, Depth-3 beam, LP Nash solver
│   │   ├── live-turn.ts          # Live turn solver API (Fast / Deep / Ultra + state overrides)
│   │   ├── team-preview-cli.ts   # Instant 6v6 Team Preview CLI / API backend
│   │   └── ml/
│   │       ├── entity-features.ts # Partitioned 2048-dim sparse + 48-dim dense feature extractor
│   │       ├── nnue.ts            # Pure-TS Sparse Entity-NNUE with AdamW & cosine warmup
│   │       ├── policy-net.ts      # Listwise Softmax Cross-Entropy EntityPolicyNet
│   │       ├── preview-net.ts     # Neural 6v6 Team Preview (90 bring plans + opp lead predictor)
│   │       ├── mcts.ts            # Decoupled Simultaneous-Move PUCT-MCTS tree search
│   │       ├── rl-selfplay.ts     # Multi-core MCTS self-play data generator
│   │       ├── rl-train.ts        # Replay-anchored Value, Policy & 6v6 Preview trainer
│   │       ├── rl-loop.ts         # Auto-gating AlphaZero RL loop + anti-drift Arena gate
│   │       └── arena.ts           # Side-swapped Meta Arena benchmark harness
│   └── test/                      # 6 automated test suites (cloning, Nash, calc, mechanics, ML)
├── web/                           # React + TypeScript + Tailwind + Vite Decision Visualizer
└── data/
    ├── teams/                     # Custom 66-SP teams + 30 extracted 1684–1892 Elo Meta Teams
    └── models/                    # Trained Stage 4 Champion models & training history
```
