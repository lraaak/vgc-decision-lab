# VGC Doubles Matchup Simulator & Decision Visualizer (Stage 1 Plan)

## 1. Project Overview
A local Pokémon VGC Doubles matchup simulator and turn-by-turn decision visualizer built for **Gen 9 Champions VGC 2026 Regulation M-C** (`gen9championsvgc2026regmc`, Open Team Sheets, Mega Evolution enabled).

Given two teams via **Pokepaste URLs** (or raw Pokepaste text), the system:
1. Runs battles locally using Pokémon Showdown's official battle engine.
2. Evaluates each turn as a **1-turn simultaneous-move zero-sum game** (8x8 payoff matrix of top joint actions) solved for a **Mixed Strategy Nash Equilibrium**.
3. Integrates `@smogon/calc` for exact damage calculations, OHKO/2HKO thresholds, and move pruning.
4. Performs **Turn Grading (EV Loss)** against the opponent's Nash mixed strategy to grade played turns as **Best**, **Inaccuracy**, or **Blunder**, exposing the exact counter-play that punishes mistakes.
5. Exports structured turn-by-turn decision logs and renders them in an interactive **React Decision Visualizer** (payoff heatmap, Nash strategy weights, turn grading badges, `@smogon/calc` damage descriptors, post-turn state inspector, and Team Preview lead matchup analysis).

---

## 2. Strict Non-Goals (Do NOT Build)
- **No Reinforcement Learning / Neural Networks / PyTorch** (Stage 1 is pure game-theoretic search + heuristic evaluation).
- **No custom battle engine** (never reimplement Pokémon damage calcs, speed tiers, or abilities—always delegate to `pokemon-showdown` and `@smogon/calc`).
- **No live Showdown ladder client** (local offline simulation and analysis only).
- **No replay scraping** in this phase.
- **No bundled local sprite PNGs** (use Showdown CDN and PokéAPI CDN URLs).

---

## 3. Tech Stack & Directory Structure
- **Runtime:** Node.js (v20+) + TypeScript (strict mode)
- **Battle Engine:** `pokemon-showdown` (local clone for Champions Reg M-C & Mega Evolution support)
- **Damage Calculator:** `@smogon/calc` (Gen 9 Doubles, Level 50, with fallback for custom Reg M-C Megas)
- **LP / Nash Solver:** `javascript-lp-solver` (Simplex LP solver in TypeScript)
- **Frontend:** React 18 + Vite + TypeScript + Tailwind CSS + Lucide Icons

```text
vgc-decision-lab/
├── PLAN.md                     # Canonical architecture & milestone specification
├── package.json
├── engine/
│   ├── src/
│   │   ├── pokepaste.ts        # Fetch & parse Pokepaste URLs -> Showdown packed teams
│   │   ├── simulator.ts        # Battle runner, state cloning, RNG rollout helper
│   │   ├── calc.ts             # @smogon/calc wrapper (Doubles, Lvl 50, Reg M-C fallback)
│   │   ├── actions.ts          # Doubles + Mega joint action generator & top-8 pruner
│   │   ├── evaluator.ts        # Heuristic board state evaluator [-1.0, +1.0]
│   │   ├── nash.ts             # 8x8 payoff matrix builder, LP Nash solver, Turn Grading
│   │   ├── leads.ts            # Team Preview 4-of-6 bring & Top 3 Leads analyzer
│   │   ├── leads-cli.ts        # CLI for 3x3 Lead Matrix match simulations
│   │   ├── logger.ts           # Exports TurnLog & MatchLog JSON files for visualizer
│   │   └── cli.ts              # CLI entry point (single match, batch N games, lead matrix)
│   └── test/
│       ├── test-cloning.ts     # Mid-turn battle immutability across 64 rollouts
│       ├── test-nash-game.ts   # Full Nash-vs-Nash battle loop
│       ├── test-stat-drops-priority.ts # Stat drop resetting & priority trap avoidance
│       └── test-comprehensive-mechanics.ts # 5 VGC strategic mechanics modules
├── web/                        # Vite + React + Tailwind visualizer
│   ├── src/
│   │   ├── components/
│   │   │   ├── BoardHeader.tsx         # Active mons, HP%, Mega status, field timers
│   │   │   ├── PayoffHeatmap.tsx       # Interactive 8x8 color-coded matrix
│   │   │   ├── StrategySidebar.tsx     # Nash strategy % bars, Turn Grade badge, EV Loss
│   │   │   ├── CellInspector.tsx       # Post-turn diffs + @smogon/calc fullDesc() lines
│   │   │   ├── TopRecommendations.tsx  # Top 3/5 cleanest moves tab
│   │   │   ├── LeadMatrixView.tsx      # 3x3 Lead Matchup Matrix & bring-4 explanations
│   │   │   └── PokemonSprite.tsx       # Showdown CDN + PokéAPI fallback renderer
│   │   ├── utils/
│   │   │   └── sprites.ts              # CDN URL generators (no local PNG bundling)
│   │   ├── types.ts                    # Frontend TypeScript interfaces
│   │   └── App.tsx                     # 3-tab main visualizer shell
│   └── public/
│       ├── match.json                  # Active match log
│       └── leads_analysis.json         # Team preview lead matrix data
└── data/
    ├── teams/                          # Local .txt Pokepaste fixtures
    └── logs/                           # Generated match JSON logs
```

---

## 4. Technical Specifications & Integrations

### 4.1 Damage Calculator Integration (`engine/src/calc.ts`)
- **Wrapper Specification:**
  - Standard environment: `Generations.get(9)`, `gameType: 'Doubles'`, `level: 50`.
  - Account for active field conditions: Weather (`Sun`, `Rain`, `Sand`, `Snow`), Terrain (`Electric`, `Grassy`, `Misty`, `Psychic`), active Tailwind, Screens (`Reflect`, `Light Screen`, `Aurora Veil`), and stat stages (`boosts`).
- **Reg M-C Fallback Mechanism:**
  - If `@smogon/calc` throws or does not recognize custom Champions Mega forms (e.g., *Mega Absol Z*, *Mega Garchomp Z*, *Mega Lucario Z*, *Mega Staraptor*), catch the exception gracefully and fall back to the actual damage/HP delta observed from the `pokemon-showdown` rollout.
- **Application Points:**
  1. **Action Pruner (`engine/src/actions.ts`):** Estimate lethal KO thresholds and damage percentages to rank and pick candidate joint actions, ensuring true lethal attacks and priority finishes are never pruned away.
  2. **Cell Inspector (`engine/src/logger.ts` -> `web/src/components/CellInspector.tsx`):** Attach human-readable `result.fullDesc()` strings (e.g., `"252+ Atk Kingambit Sucker Punch vs. 0 HP / 0 Def Gholdengo: 146-174 (90.1 - 107.4%) -- 43.8% chance to OHKO"`) to each cell summary.

### 4.2 Turn Grading ("Was This Turn Right?") (`engine/src/nash.ts`)
In `engine/src/nash.ts`, after constructing the 8×8 payoff matrix $M$ and computing the Nash game value $v^*$ and the opponent's optimal mixed strategy $q$:
- **Expected Value (EV) Formulation:**
  For every candidate joint action $A_i$ (and specifically for the played action $A_{\text{chosen}}$), compute its Expected Value against the opponent's Nash mixed strategy:
  $$EV(A_i) = \sum_{j=1}^{n} q_j \cdot M[i][j]$$
- **EV Loss Formulation:**
  $$EVLoss(A_i) = EV(A_i) - v^*$$
  *(Note: Since $v^*$ is the minimax value, $EVLoss \le 0$ for any action).*
- **Turn Grade Classification:**
  - **`Best`**: $EVLoss \ge -0.02$ (or Nash played probability $p_i \ge 0.10$). The action is optimal or near-optimal within numerical tolerance.
  - **`Inaccuracy`**: $-0.10 \le EVLoss < -0.02$. The action gives up slight win equity against an optimal opponent.
  - **`Blunder`**: $EVLoss < -0.10$. The action gives up significant game equity and can be heavily punished.
- **Punishing Counter-Play Identification:**
  - Compute `bestCounterIndex`: the opponent column $j$ that minimizes $M[\text{chosen}][j]$:
    $$\text{bestCounterIndex} = \arg\min_j M[\text{chosen}][j]$$
  - Expose this in `TurnLog` JSON so the visualizer can display: *"Punished by Opponent: [Move Label]"*.

### 4.3 Visualizer Additions (`web/`)
1. **StrategySidebar (`web/src/components/StrategySidebar.tsx`):**
   - Display a prominent Turn Grade Badge (`Best` in emerald, `Inaccuracy` in amber, `Blunder` in rose).
   - Display the `EV Loss` metric (e.g., `-0.00 EV` or `-0.14 EV`).
   - If graded `Inaccuracy` or `Blunder`, render an alert banner showing the punishing counter-play action label.
2. **CellInspector (`web/src/components/CellInspector.tsx`):**
   - In addition to post-turn HP bars and KOs, render the `@smogon/calc` `fullDesc()` strings inside the selected cell.
3. **Sprites CDN Specification (`web/src/utils/sprites.ts`, `PokemonSprite.tsx`):**
   - Do NOT bundle local PNG files in repository assets.
   - Primary: Pokémon Showdown Gen 5 animated/static sprites:
     `https://play.pokemonshowdown.com/sprites/gen5/{spriteid}.png`
   - Secondary / Fallbacks:
     `https://play.pokemonshowdown.com/sprites/ani/{spriteid}.gif`
     `https://play.pokemonshowdown.com/sprites/dex/{spriteid}.png`
     `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/{spriteid}.png`

### 4.4 Turn Log JSON Schema Extension (`engine/src/logger.ts`, `web/src/types.ts`)
```json
{
  "turn": 1,
  "gameValue": 0.131,
  "grade": "Best",
  "evLoss": -0.001,
  "bestCounterIndex": 3,
  "boardBefore": { ... },
  "p1Actions": [ ... ],
  "p2Actions": [ ... ],
  "payoffMatrix": [ ... ],
  "cellSummaries": [
    [
      {
        "p1KOs": [],
        "p2KOs": ["Gholdengo"],
        "score": -0.45,
        "calcDescs": [
          "252+ Atk Kingambit Sucker Punch vs. 0 HP / 0 Def Gholdengo: 146-174 (90.1 - 107.4%) -- 43.8% chance to OHKO"
        ],
        "notes": "Lethal Sucker Punch lands"
      }
    ]
  ],
  "chosenP1Index": 4,
  "chosenP2Index": 3
}
```

---

## 5. Phased Milestones (Strict Build Order)

### Milestone 1 — Showdown + Pokepaste Runner [COMPLETED]
- Set up project, TypeScript configuration, and `pokemon-showdown` local engine integration.
- Implement `pokepaste.ts` and `simulator.ts` running full Reg M-C Doubles battles.
- *Status:* Verified and operational.

### Milestone 2 — State Cloning & Action Pruner [COMPLETED — Enhancement Scheduled]
- Implemented `actions.ts` generating all legal Doubles + Mega joint actions and pruning to top 8.
- Verified `cloneBattle()` immutability across 64 rollouts (`npm run test:clone`).
- Implemented 5 VGC tactical modules (Redirection/Immunities, Speed Decay, Protect Decay, Positioning/Intimidate/Fake Out, Win Condition Preservation).
- **Extension Addition:** Add `@smogon/calc` helper (`engine/src/calc.ts`) with Reg M-C fallback; use in `actions.ts` for lethal damage pre-filtering.

### Milestone 3 — Heuristic Evaluator, 8x8 Nash Solver & Turn Grading [COMPLETED — Enhancement Scheduled]
- Implemented `evaluator.ts` and `nash.ts` solving 8×8 zero-sum matrix games via Simplex LP.
- Implemented Team Preview bring-4 and Top 3 Leads evaluation (`engine/src/leads.ts`).
- **Extension Addition:** Implement Turn Grading in `engine/src/nash.ts` ($ev$, $evLoss$, `Best`/`Inaccuracy`/`Blunder` classification, and `bestCounterIndex`).

### Milestone 4 — Batch Runner & JSON Logger [COMPLETED — Enhancement Scheduled]
- Implemented `logger.ts` serializing full matches to JSON.
- Added CLI commands `npm run sim:match`, `npm run sim:leads`, and `npm run sim:batch`.
- **Extension Addition:** Update `TurnLog` and `CellSummary` JSON interfaces with `grade`, `evLoss`, `bestCounterIndex`, and `calcDescs`.

### Milestone 5 — React Decision Visualizer [COMPLETED]
- Built Vite + React + Tailwind web visualizer with `BoardHeader`, `PayoffHeatmap`, `StrategySidebar`, `CellInspector`, `TopRecommendations`, and `LeadMatrixView`.
- **Extension Addition:** Updated `StrategySidebar.tsx` with Turn Grade badges, EV loss, and punishing counter banner. Updated `CellInspector.tsx` with damage calculation descriptors. Verified Showdown Gen 5 CDN sprites.
- **Interactive Live Battle Assistant (`LiveBattleAssistant.tsx`):** Added 4th visualizer tab allowing user to select custom P1 4-brings (2 Leads + 2 Bench) and opponent visible 2 Leads (with back 2 initially hidden/unrevealed). Solves the live state via real-time Node API `/api/live-turn` in ~150ms, rendering optimal play recommendations, opponent counter-play, and `@smogon/calc` payoff matrix.
