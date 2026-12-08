import fs from 'fs';
import path from 'path';
import { Dex, Teams } from 'pokemon-showdown';
import { loadPokepasteText, parsePokepaste, PokemonSet } from './pokepaste.js';
import { createBattle } from './simulator.js';

function findProjectRoot(): string {
  const candidates = [
    process.cwd(),
    path.resolve(process.cwd(), '..'),
    process.argv[1] ? path.resolve(path.dirname(process.argv[1]), '../..') : ''
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'data', 'teams'))) return dir;
  }
  return process.cwd();
}

const PROJECT_ROOT = findProjectRoot();
const TEAMS_DIR = path.join(PROJECT_ROOT, 'data', 'teams');
const META_DIR = path.join(TEAMS_DIR, 'meta');
const PUBLIC_TEAMS_JSON = path.join(PROJECT_ROOT, 'web', 'public', 'teams_data.json');

interface MoveData {
  name: string;
  type: string;
  category: string;
  basePower: number;
  accuracy: number | true;
  priority: number;
}

interface PokemonSetData {
  name: string;
  species: string;
  types: string[];
  item: string;
  ability: string;
  nature: string;
  plusStat?: string;
  minusStat?: string;
  totalSP: number;
  sp: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number };
  stats: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number };
  moves: string[];
  movesData: MoveData[];
}

function evToSp(ev: number): number {
  if (!ev || ev <= 0) return 0;
  return Math.min(32, Math.floor((ev + 4) / 8));
}

function calcStatLv50(base: number, iv: number, ev: number, isHp: boolean, natureMult: number): number {
  if (isHp) {
    if (base === 1) return 1;
    return Math.floor(((2 * base + iv + Math.floor(ev / 4)) * 50) / 100) + 60;
  }
  const raw = Math.floor(((2 * base + iv + Math.floor(ev / 4)) * 50) / 100) + 5;
  return Math.floor(raw * natureMult);
}

export function buildTeamMetadata(sets: PokemonSet[]): PokemonSetData[] {
  const dex = Dex.forFormat('gen9championsvgc2026regmc');

  return sets.slice(0, 6).map(s => {
    const spData = dex.species.get(s.species || s.name);
    const natureData = dex.natures.get(s.nature || 'Serious');
    const bs = spData.baseStats || { hp: 80, atk: 80, def: 80, spa: 80, spd: 80, spe: 80 };
    const rawEvs = s.evs || {};
    const ivs = s.ivs || {};
    const rawVals = [rawEvs.hp || 0, rawEvs.atk || 0, rawEvs.def || 0, rawEvs.spa || 0, rawEvs.spd || 0, rawEvs.spe || 0];
    const rawSum = rawVals.reduce((a, b) => a + b, 0);
    const rawMax = Math.max(...rawVals);
    const isChampionsSP = rawSum > 0 && rawSum <= 66 && rawMax <= 32;

    const getIv = (k: string) => (ivs[k] !== undefined ? ivs[k] : 31);
    const getSp = (k: string) => {
      const v = rawEvs[k] || 0;
      return isChampionsSP ? v : evToSp(v);
    };
    const getEv = (k: string) => {
      const v = rawEvs[k] || 0;
      return isChampionsSP ? (v <= 0 ? 0 : Math.min(252, (v - 1) * 8 + 4)) : v;
    };
    const getNat = (k: string) => {
      if (natureData.plus === k) return 1.1;
      if (natureData.minus === k) return 0.9;
      return 1.0;
    };

    const spObj = {
      hp: getSp('hp'),
      atk: getSp('atk'),
      def: getSp('def'),
      spa: getSp('spa'),
      spd: getSp('spd'),
      spe: getSp('spe')
    };
    const totalSP = spObj.hp + spObj.atk + spObj.def + spObj.spa + spObj.spd + spObj.spe;

    const stats = {
      hp: calcStatLv50(bs.hp, getIv('hp'), getEv('hp'), true, 1.0),
      atk: calcStatLv50(bs.atk, getIv('atk'), getEv('atk'), false, getNat('atk')),
      def: calcStatLv50(bs.def, getIv('def'), getEv('def'), false, getNat('def')),
      spa: calcStatLv50(bs.spa, getIv('spa'), getEv('spa'), false, getNat('spa')),
      spd: calcStatLv50(bs.spd, getIv('spd'), getEv('spd'), false, getNat('spd')),
      spe: calcStatLv50(bs.spe, getIv('spe'), getEv('spe'), false, getNat('spe'))
    };

    const movesData: MoveData[] = (s.moves || []).map(m => {
      const mv = dex.moves.get(m);
      return {
        name: mv.exists ? mv.name : m,
        type: mv.exists ? mv.type : 'Normal',
        category: mv.exists ? mv.category : 'Status',
        basePower: mv.exists ? (mv.basePower || 0) : 0,
        accuracy: mv.exists ? mv.accuracy : true,
        priority: mv.exists ? (mv.priority || 0) : 0
      };
    });

    return {
      name: spData.exists ? spData.name : (s.species || s.name),
      species: spData.exists ? spData.name : (s.species || s.name),
      types: spData.exists && spData.types ? [...spData.types] : ['Normal'],
      item: s.item || '',
      ability: s.ability || (spData.abilities ? spData.abilities[0] : ''),
      nature: natureData.exists ? natureData.name : (s.nature || 'Serious'),
      plusStat: natureData.plus || undefined,
      minusStat: natureData.minus || undefined,
      totalSP,
      sp: spObj,
      stats,
      moves: movesData.map(m => m.name),
      movesData
    };
  });
}

function writeFileAtomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, content, 'utf-8');
  fs.renameSync(tmp, filePath);
}

function rebuildPublicTeamsData(): { p1: PokemonSetData[]; p2: PokemonSetData[] } {
  const p1Raw = fs.readFileSync(path.join(TEAMS_DIR, 'team1.txt'), 'utf-8');
  const p2Raw = fs.readFileSync(path.join(TEAMS_DIR, 'team2.txt'), 'utf-8');
  const p1Sets = parsePokepaste(p1Raw);
  const p2Sets = parsePokepaste(p2Raw);

  const teamsData = {
    p1: buildTeamMetadata(p1Sets),
    p2: buildTeamMetadata(p2Sets)
  };
  writeFileAtomic(PUBLIC_TEAMS_JSON, JSON.stringify(teamsData, null, 2));
  return teamsData;
}

function listAvailableTeams() {
  const entries: Array<{
    name: string;
    relPath: string;
    isMeta: boolean;
    species: string[];
  }> = [];

  const scan = (dir: string, isMeta: boolean) => {
    if (!fs.existsSync(dir)) return;
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.txt')).sort();
    for (const f of files) {
      const full = path.join(dir, f);
      try {
        const raw = fs.readFileSync(full, 'utf-8');
        const sets = Teams.import(raw) || [];
        if (sets.length >= 4) {
          entries.push({
            name: path.basename(f, '.txt'),
            relPath: path.relative(PROJECT_ROOT, full).replace(/\\/g, '/'),
            isMeta,
            species: sets.slice(0, 6).map((s: any) => s.species || s.name)
          });
        }
      } catch {
        // skip unreadable
      }
    }
  };

  scan(TEAMS_DIR, false);
  scan(META_DIR, true);

  const p1Raw = fs.existsSync(path.join(TEAMS_DIR, 'team1.txt'))
    ? fs.readFileSync(path.join(TEAMS_DIR, 'team1.txt'), 'utf-8')
    : '';
  const p2Raw = fs.existsSync(path.join(TEAMS_DIR, 'team2.txt'))
    ? fs.readFileSync(path.join(TEAMS_DIR, 'team2.txt'), 'utf-8')
    : '';

  const teamsData = rebuildPublicTeamsData();
  return { teams: entries, teamsData, p1Raw, p2Raw };
}

function sanitizeSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

async function handleRequest(payload: any) {
  const action = payload?.action || 'list';

  if (action === 'list') {
    return listAvailableTeams();
  }

  if (action === 'swap') {
    const p1Path = path.join(TEAMS_DIR, 'team1.txt');
    const p2Path = path.join(TEAMS_DIR, 'team2.txt');
    const p1Raw = fs.readFileSync(p1Path, 'utf-8');
    const p2Raw = fs.readFileSync(p2Path, 'utf-8');
    writeFileAtomic(p1Path, p2Raw);
    writeFileAtomic(p2Path, p1Raw);
    const listed = listAvailableTeams();
    return { ...listed, message: 'Swapped Your Team (P1) and Opponent Team (P2).' };
  }

  if (action === 'import') {
    const side: 'p1' | 'p2' = payload.side === 'p2' ? 'p2' : 'p1';
    let source: string = (payload.source || '').trim();
    if (!source) {
      throw new Error('Please paste a Pokepaste URL, raw Showdown team text, or select a saved team.');
    }

    // If source is a relative path inside data/teams, resolve safely within PROJECT_ROOT
    if (!source.includes('\n') && !source.startsWith('http') && source.endsWith('.txt')) {
      const candidatePath = path.resolve(PROJECT_ROOT, source);
      if (candidatePath.startsWith(TEAMS_DIR) && fs.existsSync(candidatePath)) {
        source = candidatePath;
      }
    }

    const rawText = await loadPokepasteText(source);
    const sets = parsePokepaste(rawText);
    if (sets.length < 4) {
      throw new Error(`A VGC Doubles team needs at least 4 Pokémon (found ${sets.length}).`);
    }

    // Validate the team starts a clean Reg M-C Showdown doubles battle
    const packed = Teams.pack(sets);
    try {
      const testBattle = createBattle(packed, packed, { formatId: 'gen9championsvgc2026regmc' });
      testBattle.makeChoices('team 1234', 'team 1234');
      if (testBattle.p1.active.filter(Boolean).length < 2) {
        throw new Error('Team could not send out 2 active Pokémon in Doubles.');
      }
    } catch (err: any) {
      throw new Error(`Showdown validation failed: ${err?.message || 'Invalid team format'}`);
    }

    // Save into active team1.txt or team2.txt
    const targetFile = path.join(TEAMS_DIR, side === 'p1' ? 'team1.txt' : 'team2.txt');
    writeFileAtomic(targetFile, rawText.trim() + '\n');

    // Optional: also save a permanent copy into data/teams/<slug>.txt (joins RL pool!)
    let savedCopyPath: string | null = null;
    if (payload.saveAsName && typeof payload.saveAsName === 'string' && payload.saveAsName.trim()) {
      const slug = sanitizeSlug(payload.saveAsName.trim());
      if (slug && slug !== 'team1' && slug !== 'team2') {
        const dest = path.join(TEAMS_DIR, `${slug}.txt`);
        writeFileAtomic(dest, rawText.trim() + '\n');
        savedCopyPath = `data/teams/${slug}.txt`;
      }
    }

    const listed = listAvailableTeams();
    return {
      ...listed,
      savedCopyPath,
      message: `Loaded ${sets.length} Pokémon into ${side === 'p1' ? 'Your Team (P1)' : 'Opponent Team (P2)'}${savedCopyPath ? ` and saved to ${savedCopyPath}` : ''}!`
    };
  }

  throw new Error(`Unknown action: ${action}`);
}

if (process.argv[1] && process.argv[1].includes('team-manager')) {
  let payload: any = { action: 'list' };
  const arg = process.argv[2];
  if (arg && arg.startsWith('{')) {
    payload = JSON.parse(arg);
  } else if (arg) {
    payload = { action: arg };
  }

  handleRequest(payload)
    .then(res => {
      console.log(JSON.stringify(res));
    })
    .catch(err => {
      console.error(err?.message || String(err));
      process.exit(1);
    });
}
