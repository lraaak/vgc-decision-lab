import fs from 'fs';
import path from 'path';
import { Dex, Teams } from 'pokemon-showdown';
import { createBattle } from '../simulator.js';
import { MetaPriors } from './model-loader.js';

interface ExtractedTeamCandidate {
  rating: number;
  replayId: string;
  isWinner: boolean;
  species: string[];
  observedMoves: Record<string, Set<string>>;
  observedItems: Record<string, string>;
  observedAbilities: Record<string, string>;
  megaSpecies: Set<string>;
}

const KNOWN_MEGA_STONES: Record<string, string> = {
  'Floette-Eternal': 'Floettite',
  'Salamence': 'Salamencite',
  'Gengar': 'Gengarite',
  'Charizard': 'Charizardite Y',
  'Tyranitar': 'Tyranitarite',
  'Staraptor': 'Staraptite',
  'Garchomp': 'Garchompite',
  'Delphox': 'Delphoxite',
  'Froslass': 'Froslassite',
  'Metagross': 'Metagrossite',
  'Venusaur': 'Venusaurite',
  'Blastoise': 'Blastoisinite',
  'Gardevoir': 'Gardevoirite',
  'Baxcalibur': 'Baxcalibrite',
  'Camerupt': 'Cameruptite',
  'Banette': 'Banettite',
  'Aerodactyl': 'Aerodactylite',
  'Abomasnow': 'Abomasite',
  'Swampert': 'Swampertite',
  'Starmie': 'Starminite',
  'Golisopod': 'Golisopodite',
  'Meowstic': 'Meowsticite',
  'Scovillain': 'Scovillainite',
  'Chandelure': 'Chandelurite',
  'Dragonite': 'Dragoninite',
  'Raichu': 'Raichunite X'
};

const COMPETITIVE_ITEM_POOL = [
  'Focus Sash',
  'Assault Vest',
  'Sitrus Berry',
  'Safety Goggles',
  'Clear Amulet',
  'Life Orb',
  'Covert Cloak',
  'Choice Specs',
  'Choice Scarf',
  'Choice Band',
  'Leftovers',
  'Rocky Helmet',
  'Booster Energy',
  'Mental Herb',
  'Eviolite',
  'Heavy-Duty Boots',
  'Lum Berry',
  'Electric Seed',
  'Grassy Seed',
  'Psychic Seed',
  'Misty Seed',
  'Mystic Water',
  'Charcoal',
  'Black Glasses',
  'Miracle Seed',
  'Spell Tag',
  'Sharp Beak',
  'Muscle Band',
  'Wise Glasses'
];

const SIGNATURE_ITEMS: Record<string, string[]> = {
  'Incineroar': ['Safety Goggles', 'Sitrus Berry', 'Assault Vest'],
  'Rillaboom': ['Assault Vest', 'Miracle Seed', 'Sitrus Berry'],
  'Sneasler': ['Focus Sash', 'Grassy Seed', 'Psychic Seed', 'Clear Amulet'],
  'Pelipper': ['Focus Sash', 'Damp Rock', 'Covert Cloak'],
  'Basculegion': ['Choice Scarf', 'Choice Band', 'Life Orb', 'Mystic Water'],
  'Basculegion-F': ['Choice Specs', 'Life Orb', 'Focus Sash'],
  'Kingambit': ['Black Glasses', 'Assault Vest', 'Clear Amulet'],
  'Gholdengo': ['Leftovers', 'Choice Specs', 'Life Orb', 'Metal Coat'],
  'Whimsicott': ['Covert Cloak', 'Focus Sash', 'Mental Herb'],
  'Archaludon': ['Assault Vest', 'Power Herb', 'Leftovers'],
  'Indeedee-F': ['Psychic Seed', 'Safety Goggles', 'Rocky Helmet'],
  'Armarouge': ['Life Orb', 'Weakness Policy', 'Focus Sash'],
  'Farigiraf': ['Throat Spray', 'Safety Goggles', 'Sitrus Berry'],
  'Amoonguss': ['Rocky Helmet', 'Sitrus Berry', 'Mental Herb'],
  'Grimmsnarl': ['Light Clay', 'Covert Cloak', 'Sitrus Berry'],
  'Raichu': ['Focus Sash', 'Assault Vest', 'Air Balloon'],
  'Excadrill': ['Focus Sash', 'Clear Amulet', 'Life Orb'],
  'Dragonite': ['Choice Band', 'Loaded Dice', 'Clear Amulet'],
  'Annihilape': ['Leftovers', 'Sitrus Berry', 'Safety Goggles'],
  'Milotic': ['Sitrus Berry', 'Leftovers', 'Adrenaline Orb'],
  'Primarina': ['Throat Spray', 'Life Orb', 'Leftovers'],
  'Volcarona': ['Leftovers', 'Sitrus Berry', 'Covert Cloak'],
  'Ursaluna': ['Flame Orb', 'Assault Vest', 'Sitrus Berry'],
  'Torkoal': ['Charcoal', 'Choice Specs', 'Eject Pack']
};

const PREFERRED_ABILITIES: Record<string, string> = {
  'Incineroar': 'Intimidate',
  'Salamence': 'Intimidate',
  'Staraptor': 'Intimidate',
  'Rillaboom': 'Grassy Surge',
  'Indeedee-F': 'Psychic Surge',
  'Pelipper': 'Drizzle',
  'Politoed': 'Drizzle',
  'Torkoal': 'Drought',
  'Tyranitar': 'Sand Stream',
  'Abomasnow': 'Snow Warning',
  'Whimsicott': 'Prankster',
  'Grimmsnarl': 'Prankster',
  'Talonflame': 'Gale Wings',
  'Sneasler': 'Unburden',
  'Basculegion': 'Swift Swim',
  'Basculegion-F': 'Swift Swim',
  'Excadrill': 'Sand Rush',
  'Kingambit': 'Defiant',
  'Annihilape': 'Defiant',
  'Milotic': 'Competitive',
  'Gholdengo': 'Good as Gold',
  'Farigiraf': 'Armor Tail',
  'Raichu': 'Lightning Rod',
  'Archaludon': 'Stamina',
  'Amoonguss': 'Regenerator',
  'Dragonite': 'Multiscale',
  'Garchomp': 'Rough Skin',
  'Charizard': 'Solar Power',
  'Venusaur': 'Chlorophyll',
  'Armarouge': 'Flash Fire',
  'Primarina': 'Liquid Voice',
  'Ursaluna': 'Guts',
  'Volcarona': 'Flame Body'
};

function cleanSpeciesName(raw: string): string {
  const base = (raw || '').split(',')[0].trim();
  return base.replace(/-Mega(-[XY])?$/i, '');
}

function parseTeamCandidatesFromReplay(replayJson: any): ExtractedTeamCandidate[] {
  const log: string = replayJson?.log || '';
  if (!log) return [];
  const rating: number = replayJson?.rating || 0;
  const replayId: string = replayJson?.id || 'unknown';
  const lines = log.split('\n');

  let p1Name = '';
  let p2Name = '';
  let winnerSide: 'p1' | 'p2' | null = null;

  const rosters: Record<'p1' | 'p2', string[]> = { p1: [], p2: [] };
  const moves: Record<'p1' | 'p2', Record<string, Set<string>>> = { p1: {}, p2: {} };
  const items: Record<'p1' | 'p2', Record<string, string>> = { p1: {}, p2: {} };
  const abilities: Record<'p1' | 'p2', Record<string, string>> = { p1: {}, p2: {} };
  const megas: Record<'p1' | 'p2', Set<string>> = { p1: new Set(), p2: new Set() };
  const nickToSpecies: Record<'p1' | 'p2', Map<string, string>> = { p1: new Map(), p2: new Map() };

  const parseSideNick = (raw: string): { side: 'p1' | 'p2'; nick: string } | null => {
    const m = raw.match(/^(p[12])[ab]?:\s*(.+)$/);
    if (!m) return null;
    return { side: m[1] as 'p1' | 'p2', nick: m[2].trim() };
  };

  for (const line of lines) {
    if (!line.startsWith('|')) continue;
    const p = line.split('|');
    const cmd = p[1];

    if (cmd === 'player') {
      if (p[2] === 'p1' && p[3]) p1Name = p[3].trim();
      else if (p[2] === 'p2' && p[3]) p2Name = p[3].trim();
    } else if (cmd === 'poke') {
      const side = p[2] as 'p1' | 'p2';
      if (side === 'p1' || side === 'p2') {
        const sp = cleanSpeciesName(p[3] || '');
        if (sp && rosters[side].length < 6) rosters[side].push(sp);
      }
    } else if (cmd === 'switch' || cmd === 'drag') {
      const id = parseSideNick(p[2] || '');
      if (id) {
        const sp = cleanSpeciesName(p[3] || '');
        if (sp) nickToSpecies[id.side].set(id.nick, sp);
      }
    } else if (cmd === 'move') {
      const id = parseSideNick(p[2] || '');
      const mv = (p[3] || '').trim();
      if (id && mv) {
        const sp = nickToSpecies[id.side].get(id.nick);
        if (sp) {
          if (!moves[id.side][sp]) moves[id.side][sp] = new Set();
          moves[id.side][sp].add(mv);
        }
      }
    } else if (cmd === '-mega') {
      const id = parseSideNick(p[2] || '');
      const stone = (p[4] || '').trim();
      if (id) {
        const sp = nickToSpecies[id.side].get(id.nick) || cleanSpeciesName(p[3] || '');
        if (sp) {
          megas[id.side].add(sp);
          if (stone) items[id.side][sp] = stone;
        }
      }
    } else if (cmd === '-item' || cmd === '-enditem') {
      const id = parseSideNick(p[2] || '');
      const item = (p[3] || '').trim();
      if (id && item) {
        const sp = nickToSpecies[id.side].get(id.nick);
        if (sp && !items[id.side][sp]) items[id.side][sp] = item;
      }
    } else if (cmd === '-ability') {
      const id = parseSideNick(p[2] || '');
      const ab = (p[3] || '').trim();
      if (id && ab) {
        const sp = nickToSpecies[id.side].get(id.nick);
        if (sp && !abilities[id.side][sp]) abilities[id.side][sp] = ab;
      }
    } else if (cmd === 'win') {
      const w = (p[2] || '').trim();
      if (w === p1Name) winnerSide = 'p1';
      else if (w === p2Name) winnerSide = 'p2';
    }
  }

  const out: ExtractedTeamCandidate[] = [];
  for (const side of ['p1', 'p2'] as const) {
    if (rosters[side].length === 6) {
      out.push({
        rating,
        replayId,
        isWinner: winnerSide === side,
        species: rosters[side],
        observedMoves: moves[side],
        observedItems: items[side],
        observedAbilities: abilities[side],
        megaSpecies: megas[side]
      });
    }
  }
  return out;
}

function getLearnsetMoveIds(dex: any, speciesId: string): Set<string> {
  const result = new Set<string>();
  let curr = dex.species.get(speciesId);
  let guard = 0;
  while (curr && curr.exists && guard < 4) {
    guard++;
    const ls = dex.species.getLearnset?.(curr.id);
    if (ls && typeof ls === 'object') {
      for (const k of Object.keys(ls)) result.add(k);
    }
    if (curr.prevo) curr = dex.species.get(curr.prevo);
    else if (curr.baseSpecies && curr.baseSpecies !== curr.name) curr = dex.species.get(curr.baseSpecies);
    else break;
  }
  return result;
}

function chooseSpreadAndNature(spData: any): { nature: string; evs: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number } } {
  const bs = spData.baseStats || { hp: 80, atk: 80, def: 80, spa: 80, spd: 80, spe: 80 };
  const isPhys = bs.atk >= bs.spa;
  const isFast = bs.spe >= 85;
  const isSlowTR = bs.spe <= 55;

  // Reg M-C Champions 66-SP equivalent EVs (each 8 EVs = 1 SP -> 252=32, 244=31, 4=1; total <= 66 SP = 508 EVs)
  if (isFast) {
    return isPhys
      ? { nature: 'Jolly', evs: { hp: 4, atk: 252, def: 0, spa: 0, spd: 0, spe: 252 } }
      : { nature: 'Timid', evs: { hp: 4, atk: 0, def: 0, spa: 252, spd: 0, spe: 252 } };
  }
  if (isSlowTR) {
    return isPhys
      ? { nature: 'Brave', evs: { hp: 252, atk: 252, def: 0, spa: 0, spd: 4, spe: 0 } }
      : { nature: 'Quiet', evs: { hp: 252, atk: 0, def: 0, spa: 252, spd: 4, spe: 0 } };
  }
  return isPhys
    ? { nature: 'Adamant', evs: { hp: 244, atk: 252, def: 4, spa: 0, spd: 4, spe: 4 } }
    : { nature: 'Modest', evs: { hp: 244, atk: 0, def: 4, spa: 252, spd: 4, spe: 4 } };
}

function buildPokepasteForCandidate(
  cand: ExtractedTeamCandidate,
  priors: MetaPriors | null
): { paste: string; packed: string } | null {
  const dex = Dex.forFormat('gen9championsvgc2026regmc');
  const usedItems = new Set<string>();
  const usedSpecies = new Set<string>();
  let megaAssigned = false;

  const setBlocks: string[] = [];

  for (const rawSpecies of cand.species) {
    const sp = dex.species.get(rawSpecies);
    if (!sp || !sp.exists) return null;
    if (usedSpecies.has(sp.baseSpecies)) return null; // Species Clause
    usedSpecies.add(sp.baseSpecies);

    // 1. Choose Item (Mega Stone if observed/supported & not yet assigned, else signature/observed/pool, unique per Item Clause)
    let chosenItem = '';
    const obsItem = cand.observedItems[rawSpecies];
    if (obsItem && dex.items.get(obsItem)?.exists && !usedItems.has(obsItem)) {
      chosenItem = dex.items.get(obsItem).name;
      if (dex.items.get(chosenItem).megaStone) megaAssigned = true;
    }
    if (!chosenItem && !megaAssigned && (cand.megaSpecies.has(rawSpecies) || KNOWN_MEGA_STONES[sp.name])) {
      const stoneName = KNOWN_MEGA_STONES[sp.name];
      if (stoneName && dex.items.get(stoneName)?.exists && !usedItems.has(stoneName)) {
        chosenItem = dex.items.get(stoneName).name;
        megaAssigned = true;
      }
    }
    if (!chosenItem && SIGNATURE_ITEMS[sp.name]) {
      for (const it of SIGNATURE_ITEMS[sp.name]) {
        if (dex.items.get(it)?.exists && !usedItems.has(it)) {
          chosenItem = dex.items.get(it).name;
          break;
        }
      }
    }
    if (!chosenItem) {
      for (const it of COMPETITIVE_ITEM_POOL) {
        if (dex.items.get(it)?.exists && !usedItems.has(it)) {
          chosenItem = dex.items.get(it).name;
          break;
        }
      }
    }
    if (chosenItem) usedItems.add(chosenItem);

    // 2. Choose Ability (observed if legal on species, else preferred if legal, else slot 0)
    const legalAbilities = Object.values(sp.abilities || {}).filter(Boolean) as string[];
    let ability = legalAbilities[0] || 'Pressure';
    const obsAb = cand.observedAbilities[rawSpecies];
    if (obsAb && legalAbilities.includes(obsAb)) {
      ability = obsAb;
    } else if (PREFERRED_ABILITIES[sp.name] && legalAbilities.includes(PREFERRED_ABILITIES[sp.name])) {
      ability = PREFERRED_ABILITIES[sp.name];
    }

    // 3. Choose 4 Moves (observed moves in replay -> top real Reg M-C moves from meta_priors -> fallback Protect/STAB)
    const chosenMoves: string[] = [];
    const seenMoveIds = new Set<string>();
    const addMoveIfValid = (mNameOrId: string) => {
      if (chosenMoves.length >= 4) return;
      const mv = dex.moves.get(mNameOrId);
      if (!mv || !mv.exists || mv.isZ || mv.isMax || seenMoveIds.has(mv.id)) return;
      if (mv.id === 'struggle' || mv.id === 'hiddenpower') return;
      seenMoveIds.add(mv.id);
      chosenMoves.push(mv.name);
    };

    const obsMoveSet = cand.observedMoves[rawSpecies];
    if (obsMoveSet) {
      for (const mv of obsMoveSet) addMoveIfValid(mv);
    }

    // Fill from real Reg M-C ladder move frequencies for this species!
    const priorMoves = priors?.speciesMoveCounts?.[sp.name] || priors?.speciesMoveCounts?.[rawSpecies];
    if (priorMoves && chosenMoves.length < 4) {
      const ranked = Object.entries(priorMoves).sort((a, b) => b[1] - a[1]);
      for (const [mId] of ranked) {
        if (chosenMoves.length >= 4) break;
        addMoveIfValid(mId);
      }
    }

    // Ensure Protect if still short and not Assault Vest / Choice item
    const isChoicedOrAV = chosenItem.startsWith('Choice ') || chosenItem === 'Assault Vest';
    if (chosenMoves.length < 4 && !isChoicedOrAV) {
      addMoveIfValid('Protect');
    }

    // Fallback generic legal moves if a rare species had <4 moves observed across replays
    const fallbackMoves = ['Protect', 'Helping Hand', 'Facade', 'Tera Blast', 'Quick Attack', 'Substitute'];
    for (const fm of fallbackMoves) {
      if (chosenMoves.length >= 4) break;
      if (fm === 'Protect' && isChoicedOrAV) continue;
      addMoveIfValid(fm);
    }

    if (chosenMoves.length < 2) return null;

    const { nature, evs } = chooseSpreadAndNature(sp);
    const evParts: string[] = [];
    if (evs.hp) evParts.push(`${evs.hp} HP`);
    if (evs.atk) evParts.push(`${evs.atk} Atk`);
    if (evs.def) evParts.push(`${evs.def} Def`);
    if (evs.spa) evParts.push(`${evs.spa} SpA`);
    if (evs.spd) evParts.push(`${evs.spd} SpD`);
    if (evs.spe) evParts.push(`${evs.spe} Spe`);

    const lines = [
      chosenItem ? `${sp.name} @ ${chosenItem}` : sp.name,
      `Ability: ${ability}`,
      `Level: 50`,
      `EVs: ${evParts.join(' / ')}`,
      `${nature} Nature`,
      ...chosenMoves.map(m => `- ${m}`)
    ];
    setBlocks.push(lines.join('\n'));
  }

  const paste = setBlocks.join('\n\n') + '\n';
  const imported = Teams.import(paste);
  if (!imported || imported.length !== 6) return null;
  const packed = Teams.pack(imported);
  if (!packed) return null;

  // Validate in a live Showdown Reg M-C battle!
  try {
    const b = createBattle(packed, packed, { formatId: 'gen9championsvgc2026regmc' });
    b.makeChoices('team 1234', 'team 1234');
    if (b.p1.active.filter(Boolean).length < 2 || b.p1.requestState !== 'move') return null;
  } catch {
    return null;
  }

  return { paste, packed };
}

export async function extractMetaTeams(maxTeams = 24, minRating = 1550): Promise<string[]> {
  const replaysDir = path.resolve(process.cwd(), 'data/replays/gen9championsvgc2026regmc');
  const outDir = path.resolve(process.cwd(), 'data/teams/meta');
  const priorsPath = path.resolve(process.cwd(), 'data/models/meta_priors.json');

  if (!fs.existsSync(replaysDir)) {
    throw new Error(`No Reg M-C replays found at ${replaysDir}. Run \`npm run ml:scrape\` first.`);
  }

  const priors: MetaPriors | null = fs.existsSync(priorsPath)
    ? (JSON.parse(fs.readFileSync(priorsPath, 'utf-8')) as MetaPriors)
    : null;

  const files = fs.readdirSync(replaysDir).filter(f => f.endsWith('.json'));
  const candidates: ExtractedTeamCandidate[] = [];

  for (const f of files) {
    try {
      const json = JSON.parse(fs.readFileSync(path.join(replaysDir, f), 'utf-8'));
      if ((json.rating || 0) < minRating) continue;
      candidates.push(...parseTeamCandidatesFromReplay(json));
    } catch {
      // skip malformed file
    }
  }

  // Sort: highest Elo first, prioritizing winners!
  candidates.sort((a, b) => {
    if (b.rating !== a.rating) return b.rating - a.rating;
    return (b.isWinner ? 1 : 0) - (a.isWinner ? 1 : 0);
  });

  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  // Clear previous auto-extracted meta files before regenerating cleanly
  for (const old of fs.readdirSync(outDir)) {
    if (old.startsWith('meta_') && old.endsWith('.txt')) {
      fs.unlinkSync(path.join(outDir, old));
    }
  }

  const savedPaths: string[] = [];
  const seenSignatures = new Set<string>();

  for (const cand of candidates) {
    if (savedPaths.length >= maxTeams) break;
    const sig = [...cand.species].sort().join('|');
    if (seenSignatures.has(sig)) continue;

    // Require at least 2 different Pokémon compared to already-saved teams so pool stays maximally diverse
    let tooSimilar = false;
    const candSet = new Set(cand.species);
    for (const prevSig of seenSignatures) {
      const prevArr = prevSig.split('|');
      let overlap = 0;
      for (const s of prevArr) if (candSet.has(s)) overlap++;
      if (overlap >= 5) {
        tooSimilar = true;
        break;
      }
    }
    if (tooSimilar) continue;

    const built = buildPokepasteForCandidate(cand, priors);
    if (!built) continue;

    seenSignatures.add(sig);
    const idx = String(savedPaths.length + 1).padStart(2, '0');
    const slug = cand.species
      .slice(0, 2)
      .map(s => s.toLowerCase().replace(/[^a-z0-9]/g, ''))
      .join('_');
    const fileName = `meta_${idx}_${slug}_${cand.rating}elo.txt`;
    const dest = path.join(outDir, fileName);
    const header = `# Extracted from Reg M-C Showdown Replay ${cand.replayId} (${cand.rating} Elo${cand.isWinner ? ', Winner' : ''})\n`;
    fs.writeFileSync(dest, built.paste, 'utf-8');
    savedPaths.push(dest);
    console.log(`  [${idx}/${maxTeams}] Saved ${fileName} (${cand.species.join(', ')})`);
  }

  return savedPaths;
}

async function main() {
  const args = process.argv.slice(2);
  let maxTeams = 24;
  let minRating = 1550;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--count' && args[i + 1]) maxTeams = parseInt(args[++i], 10) || 24;
    else if (args[i] === '--minRating' && args[i + 1]) minRating = parseInt(args[++i], 10) || 1550;
  }

  console.log(`=== Extracting Top ${maxTeams} High-Elo Reg M-C Meta Teams (minRating=${minRating}) ===\n`);
  const paths = await extractMetaTeams(maxTeams, minRating);
  console.log(`\n✅ Extracted ${paths.length} Showdown-validated Reg M-C meta teams into data/teams/meta/!`);
}

if (process.argv[1] && process.argv[1].includes('extract-meta-teams')) {
  main().catch(err => {
    console.error('Meta team extraction failed:', err);
    process.exit(1);
  });
}
