# Pokémon Champions — VGC 2026 Regulation M-C Reference

**Agent Instruction:** Use this document as the ground-truth ruleset and roster context for **Pokémon Champions (Regulation M-C)**. Do **not** hardcode the full Pokédex manually—delegate legality, base stats, and Mega Evolution forms to Pokémon Showdown's `champions` mod (`gen9championsvgc2026regmc`).

---

## 1. Official VGC Battle & Team Rules (Pokémon Champions)
- **Game & Mod:** Pokémon Champions (`mod: 'champions'` in `pokemon-showdown`).
- **Format IDs:**
  - Single Battle: `gen9championsvgc2026regmc`
  - Best-of-3 (Forced OTS): `gen9championsvgc2026regmcbo3`
- **Battle Structure:**
  - **Doubles (Bring 6, Pick 4)** at Team Preview.
  - All Pokémon are auto-leveled to **Level 50**.
  - **Species Clause:** No two Pokémon may share the same National Pokédex number (e.g., Heat Rotom and Wash Rotom cannot be on the same team).
  - **Item Clause:** No duplicate held items.
- **Official In-Game Timers (Reference):**
  - Team Preview: `90s`
  - Move Time Limit: `45s`
  - Player Total Time ("Your Time"): `7m`
  - Total Game Time: `20m`
- **Open Team Sheets (OTS):**
  - Revealed info includes: Pokémon species (including forms/regional variants), Abilities, Held Items, All Known Moves, and **Stat Alignment**.

---

## 2. Regulation Set M-C Specifics
- **Active Window:** September 9, 2026 – December 2, 2026 (official format for events including 2027 LAIC).
- **Progression:** Builds on Regulation M-A and Regulation M-B, adding **29 additional Pokémon** and **6 new Mega Evolutions** over M-B.
- **Gimmick Rules:**
  - **Mega Evolution ONLY.** (One Mega Evolution per player per battle.)
  - **No Terastallization, Dynamax, or Z-Moves.** Do not generate or evaluate Tera actions.
- **New Mega Evolutions Added in Regulation M-C:**
  - Mega Absol Z
  - Mega Salamence
  - Mega Garchomp Z
  - Mega Lucario Z
  - Mega Golisopod
  - Mega Baxcalibur

---

## 3. Roster & Mega Evolution Nuances (Critical for Engine & UI)
Pokémon Champions uses a **curated roster** rather than the full National Pokédex. When parsing Pokepastes, generating actions, or rendering sprites/names in the React UI, account for the following:

1. **New & Champions-Era Mega Evolutions:**
   - The format includes both classic Mega Evolutions (e.g., Mega Tyranitar, Mega Kangaskhan, Mega Gengar, Mega Metagross, Mega Salamence) and **new Mega Evolutions** introduced in *Legends: Z-A* / *Pokémon Champions* (e.g., Mega Staraptor, Mega Dragonite, Mega Clefable, Mega Victreebel, Mega Starmie, Mega Meganium, Mega Feraligatr, Mega Skarmory, Mega Chimecho, Mega Golisopod, Mega Baxcalibur).
2. **Multi-Form & "Z" Mega Variants:**
   - Several species have multiple Mega forms depending on the held Mega Stone:
     - **X / Y Variants:** Charizard (X/Y), Raichu (X/Y).
     - **Standard / Z Variants:** Absol (Mega Absol / Mega Absol Z), Garchomp (Mega Garchomp / Mega Garchomp Z), Lucario (Mega Lucario / Mega Lucario Z).
   - **Implementation Note:** Do not assume a 1-to-1 mapping from base species name to Mega form name. Always read the actual active species/forme from Showdown's battle state (`pokemon.species.name` / `pokemon.baseSpecies`) after Mega Evolution triggers.
3. **Regional Variants:**
   - Multiple regional forms exist in the curated pool (e.g., Alolan/Galarian/Hisuian/Paldean variants of Raichu, Ninetales, Persian, Arcanine, Slowbro, Slowking, Tauros, Typhlosion). Ensure Pokepaste parsing and UI display preserve full form names.
4. **Source of Truth for Validation:**
   - Always validate teams and query dex data using `Dex.mod('champions')` and `TeamValidator('gen9championsvgc2026regmc')` inside `pokemon-showdown` so the simulator stays automatically synced with Reg M-C's exact legal roster and learnsets.