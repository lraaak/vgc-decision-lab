import fs from 'fs';
import path from 'path';
import { MetaPriors } from './model-loader.js';
import { BOARD_FEATURE_DIM } from './features.js';
import { EntityBoardInput, extractEntityReplayBoard } from './entity-features.js';

export interface ReplayTurnSample {
  features: number[];
  entity?: EntityBoardInput;
  target: number; // +1 if p1 won, -1 if p2 won
  weight: number;
  turn: number;
  rating: number;
  source: 'replay';
}

export interface ReplayPreviewSample {
  p1Roster: string[];
  p2Roster: string[];
  p1Leads: string[];
  p1Brought: string[];
  p2Leads: string[];
  p2Brought: string[];
  winner: 'p1' | 'p2';
  rating: number;
  weight: number;
}

interface TrackedMon {
  species: string;
  hpPct: number;
  fainted: boolean;
  status: string | null;
  boosts: Record<string, number>;
  isMega: boolean;
  protectedLastTurn: boolean;
}

export interface ParsedReplayOutput {
  samples: ReplayTurnSample[];
  p1Roster: string[];
  p2Roster: string[];
  p1Leads: string[];
  p2Leads: string[];
  p1Brought: string[];
  p2Brought: string[];
  moveUsage: Array<{ species: string; moveId: string }>;
  winner: 'p1' | 'p2' | null;
}

function cleanSpecies(raw: string): string {
  return (raw || '').split(',')[0].trim();
}

function parseHpCondition(cond: string): { hpPct: number; fainted: boolean; status: string | null } {
  if (!cond) return { hpPct: 100, fainted: false, status: null };
  const parts = cond.trim().split(' ');
  const hpPart = parts[0];
  const status = parts[1] || null;
  if (hpPart === '0' || status === 'fnt') {
    return { hpPct: 0, fainted: true, status: null };
  }
  const [curStr, maxStr] = hpPart.split('/');
  const cur = parseFloat(curStr);
  const max = parseFloat(maxStr || '100');
  const hpPct = max > 0 && Number.isFinite(cur) ? Math.max(0, Math.min(100, Math.round((cur / max) * 100))) : 100;
  return { hpPct, fainted: hpPct <= 0, status };
}

/**
 * Parses a single Showdown doubles replay log into structured turn feature samples (matching BOARD_FEATURE_DIM=36)
 * plus lead/bring/move statistics for Meta Priors.
 */
export function parseShowdownReplayLog(
  logText: string,
  rating = 1500
): ParsedReplayOutput {
  const lines = logText.split('\n');
  let p1Player = '';
  let p2Player = '';
  let winner: 'p1' | 'p2' | null = null;

  const p1Mons = new Map<string, TrackedMon>(); // ident-name -> state
  const p2Mons = new Map<string, TrackedMon>();
  const p1Active: [string | null, string | null] = [null, null];
  const p2Active: [string | null, string | null] = [null, null];

  const p1Roster: string[] = [];
  const p2Roster: string[] = [];
  const p1Leads: string[] = [];
  const p2Leads: string[] = [];
  const p1Brought = new Set<string>();
  const p2Brought = new Set<string>();
  const moveUsage: Array<{ species: string; moveId: string }> = [];

  let currentTurn = 0;
  let weather: string | null = null;
  let terrain: string | null = null;
  let trickRoomTurns = 0;
  let p1Tailwind = 0;
  let p2Tailwind = 0;
  let p1Screens = 0;
  let p2Screens = 0;

  const turnSnapshots: Array<{ turn: number; features: number[]; entity: EntityBoardInput }> = [];

  const getMonMap = (side: 'p1' | 'p2') => (side === 'p1' ? p1Mons : p2Mons);
  const getActive = (side: 'p1' | 'p2') => (side === 'p1' ? p1Active : p2Active);

  const parseIdent = (ident: string): { side: 'p1' | 'p2'; slot: 0 | 1 | null; nick: string } | null => {
    const m = ident.match(/^(p[12])([ab])?:\s*(.+)$/);
    if (!m) return null;
    const side = m[1] as 'p1' | 'p2';
    const slot = m[2] === 'a' ? 0 : m[2] === 'b' ? 1 : null;
    return { side, slot, nick: m[3].trim() };
  };

  const emitTurnSnapshot = (turnNum: number) => {
    const p1List = Array.from(p1Mons.values());
    const p2List = Array.from(p2Mons.values());

    // In VGC 4v4, unrevealed bench mons are assumed alive at 100% HP
    const p1Fainted = p1List.filter(m => m.fainted).length;
    const p2Fainted = p2List.filter(m => m.fainted).length;
    const p1Alive = Math.max(0, 4 - p1Fainted);
    const p2Alive = Math.max(0, 4 - p2Fainted);

    const p1KnownHp = p1List.reduce((s, m) => s + (m.fainted ? 0 : m.hpPct / 100), 0);
    const p2KnownHp = p2List.reduce((s, m) => s + (m.fainted ? 0 : m.hpPct / 100), 0);
    const p1Unrevealed = Math.max(0, 4 - p1List.length);
    const p2Unrevealed = Math.max(0, 4 - p2List.length);
    const p1HpSum = p1KnownHp + p1Unrevealed;
    const p2HpSum = p2KnownHp + p2Unrevealed;

    const p1A0 = p1Active[0] ? p1Mons.get(p1Active[0]) : undefined;
    const p1A1 = p1Active[1] ? p1Mons.get(p1Active[1]) : undefined;
    const p2A0 = p2Active[0] ? p2Mons.get(p2Active[0]) : undefined;
    const p2A1 = p2Active[1] ? p2Mons.get(p2Active[1]) : undefined;

    const p1A0Hp = p1A0 && !p1A0.fainted ? p1A0.hpPct / 100 : 0;
    const p1A1Hp = p1A1 && !p1A1.fainted ? p1A1.hpPct / 100 : 0;
    const p2A0Hp = p2A0 && !p2A0.fainted ? p2A0.hpPct / 100 : 0;
    const p2A1Hp = p2A1 && !p2A1.fainted ? p2A1.hpPct / 100 : 0;

    const sumBoosts = (mons: (TrackedMon | undefined)[]) => {
      let offPos = 0, offNeg = 0, speNet = 0, defNet = 0, stall = 0;
      for (const m of mons) {
        if (!m || m.fainted) continue;
        const prim = Math.max(m.boosts.atk || 0, m.boosts.spa || 0);
        const minOff = Math.min(m.boosts.atk || 0, m.boosts.spa || 0);
        if (prim > 0) offPos += prim;
        if (minOff < 0) offNeg += -minOff;
        speNet += m.boosts.spe || 0;
        defNet += (m.boosts.def || 0) + (m.boosts.spd || 0);
        if (m.protectedLastTurn) stall++;
      }
      return { offPos, offNeg, speNet, defNet, stall };
    };

    const b1 = sumBoosts([p1A0, p1A1]);
    const b2 = sumBoosts([p2A0, p2A1]);

    const p1Status = p1List.filter(m => !m.fainted && m.status).length;
    const p2Status = p2List.filter(m => !m.fainted && m.status).length;
    const approxHeuristic = Math.tanh(((p1Alive - p2Alive) * 1.2 + (p1HpSum - p2HpSum) * 0.8) / 3.0) * 0.95;

    const p1ActiveMega = p1Active.some(n => n && p1Mons.get(n)?.isMega && !p1Mons.get(n)?.fainted) ? 1 : 0;
    const p2ActiveMega = p2Active.some(n => n && p2Mons.get(n)?.isMega && !p2Mons.get(n)?.fainted) ? 1 : 0;
    const p1ActiveCount = p1Active.filter(n => n && !p1Mons.get(n)?.fainted).length;
    const p2ActiveCount = p2Active.filter(n => n && !p2Mons.get(n)?.fainted).length;
    const p1BenchAlive = Math.max(0, p1Alive - p1ActiveCount);
    const p2BenchAlive = Math.max(0, p2Alive - p2ActiveCount);

    const features = [
      p1Alive / 4,
      p2Alive / 4,
      (p1Alive - p2Alive) / 4,
      p1HpSum / 4,
      p2HpSum / 4,
      (p1HpSum - p2HpSum) / 4,
      (p1HpSum - p2HpSum) / 4, // weighted hp approx
      p1A0Hp,
      p1A1Hp,
      p2A0Hp,
      p2A1Hp,
      p1Tailwind / 4,
      p2Tailwind / 4,
      trickRoomTurns / 5,
      0, // activeSpeedDiff unknown without exact spreads in closed logs
      (b1.offPos - b2.offPos) / 4,
      (b1.offNeg - b2.offNeg) / 4,
      (b1.speNet - b2.speNet) / 4,
      (b1.defNet - b2.defNet) / 4,
      (p1Status - p2Status) / 4,
      b1.stall / 2,
      b2.stall / 2,
      b1.stall >= 2 ? 1 : 0,
      b2.stall >= 2 ? 1 : 0,
      weather ? 1 : 0,
      terrain ? 1 : 0,
      (p1Screens - p2Screens) / 2,
      0, // mega economy
      0, // threat p1
      0, // threat p2
      0, // threat diff
      Math.min(1.0, turnNum / 12),
      (p1A0Hp + p1A1Hp) - (p2A0Hp + p2A1Hp),
      p1Alive === 1 ? 1 : 0,
      p2Alive === 1 ? 1 : 0,
      approxHeuristic,
      0, // p1IntimBench (unknown in closed logs)
      0, // p2IntimBench
      0, // p1FakeOut
      0, // p2FakeOut
      0, // p1Sash
      0, // p2Sash
      p1ActiveMega,
      p2ActiveMega,
      0, // p1BenchCov
      0, // p2BenchCov
      0, // prioPressureDiff
      (p1BenchAlive - p2BenchAlive) / 2
    ];

    if (features.length === BOARD_FEATURE_DIM) {
      const p1ActiveObjs = [p1A0, p1A1].filter((m): m is TrackedMon => !!m && !m.fainted);
      const p2ActiveObjs = [p2A0, p2A1].filter((m): m is TrackedMon => !!m && !m.fainted);
      const p1BenchObjs = p1List.filter(m => !m.fainted && !p1ActiveObjs.includes(m));
      const p2BenchObjs = p2List.filter(m => !m.fainted && !p2ActiveObjs.includes(m));
      const entity = extractEntityReplayBoard({
        p1Active: p1ActiveObjs.map(m => ({ species: m.species, hpPct: m.hpPct, status: m.status, boosts: m.boosts })),
        p2Active: p2ActiveObjs.map(m => ({ species: m.species, hpPct: m.hpPct, status: m.status, boosts: m.boosts })),
        p1Bench: p1BenchObjs.map(m => ({ species: m.species, hpPct: m.hpPct })),
        p2Bench: p2BenchObjs.map(m => ({ species: m.species, hpPct: m.hpPct })),
        p1Fainted,
        p2Fainted,
        p1Tailwind: p1Tailwind > 0,
        p2Tailwind: p2Tailwind > 0,
        p1Screens,
        p2Screens,
        weather,
        terrain,
        trickRoom: trickRoomTurns > 0,
        turn: turnNum,
        dense: features
      });
      turnSnapshots.push({ turn: turnNum, features, entity });
    }
  };

  for (const rawLine of lines) {
    if (!rawLine.startsWith('|')) continue;
    const parts = rawLine.split('|');
    const cmd = parts[1];

    if (cmd === 'player') {
      if (parts[2] === 'p1' && parts[3]) p1Player = parts[3].trim();
      else if (parts[2] === 'p2' && parts[3]) p2Player = parts[3].trim();
    } else if (cmd === 'poke') {
      const sp = cleanSpecies(parts[3] || '');
      if (parts[2] === 'p1' && sp && p1Roster.length < 6) p1Roster.push(sp);
      else if (parts[2] === 'p2' && sp && p2Roster.length < 6) p2Roster.push(sp);
    } else if (cmd === 'switch' || cmd === 'drag') {
      const id = parseIdent(parts[2] || '');
      if (!id) continue;
      const species = cleanSpecies(parts[3] || '');
      const hpInfo = parseHpCondition(parts[4] || '100/100');
      const map = getMonMap(id.side);
      const existing = map.get(id.nick);

      const mon: TrackedMon = existing
        ? { ...existing, species, hpPct: hpInfo.hpPct, fainted: hpInfo.fainted, status: hpInfo.status, boosts: { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, protectedLastTurn: false }
        : { species, hpPct: hpInfo.hpPct, fainted: hpInfo.fainted, status: hpInfo.status, boosts: { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, isMega: species.includes('-Mega'), protectedLastTurn: false };

      map.set(id.nick, mon);
      if (id.slot !== null) getActive(id.side)[id.slot] = id.nick;

      if (id.side === 'p1') {
        p1Brought.add(species);
        if (currentTurn === 0 && p1Leads.length < 2 && !p1Leads.includes(species)) p1Leads.push(species);
      } else {
        p2Brought.add(species);
        if (currentTurn === 0 && p2Leads.length < 2 && !p2Leads.includes(species)) p2Leads.push(species);
      }
    } else if (cmd === 'turn') {
      currentTurn = parseInt(parts[2] || '1', 10);
      if (currentTurn >= 1) emitTurnSnapshot(currentTurn);
      // Reset per-turn Protect flags & tick timers
      for (const m of [...p1Mons.values(), ...p2Mons.values()]) m.protectedLastTurn = false;
      if (p1Tailwind > 0) p1Tailwind--;
      if (p2Tailwind > 0) p2Tailwind--;
      if (trickRoomTurns > 0) trickRoomTurns--;
    } else if (cmd === 'move') {
      const id = parseIdent(parts[2] || '');
      const moveName = (parts[3] || '').trim();
      const moveId = moveName.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (id && moveId) {
        const mon = getMonMap(id.side).get(id.nick);
        if (mon) {
          moveUsage.push({ species: mon.species, moveId });
          if (['protect', 'detect', 'spikyshield', 'banefulbunker', 'silktrap'].includes(moveId)) {
            mon.protectedLastTurn = true;
          }
        }
      }
    } else if (cmd === '-damage' || cmd === '-heal') {
      const id = parseIdent(parts[2] || '');
      if (id) {
        const mon = getMonMap(id.side).get(id.nick);
        if (mon) {
          const info = parseHpCondition(parts[3] || '');
          mon.hpPct = info.hpPct;
          mon.fainted = info.fainted;
          if (info.status) mon.status = info.status;
        }
      }
    } else if (cmd === 'faint') {
      const id = parseIdent(parts[2] || '');
      if (id) {
        const mon = getMonMap(id.side).get(id.nick);
        if (mon) {
          mon.hpPct = 0;
          mon.fainted = true;
        }
      }
    } else if (cmd === '-boost' || cmd === '-unboost') {
      const id = parseIdent(parts[2] || '');
      const stat = parts[3] || '';
      const amt = parseInt(parts[4] || '1', 10) * (cmd === '-boost' ? 1 : -1);
      if (id && stat) {
        const mon = getMonMap(id.side).get(id.nick);
        if (mon) mon.boosts[stat] = Math.max(-6, Math.min(6, (mon.boosts[stat] || 0) + amt));
      }
    } else if (cmd === '-status') {
      const id = parseIdent(parts[2] || '');
      if (id) {
        const mon = getMonMap(id.side).get(id.nick);
        if (mon) mon.status = parts[3] || null;
      }
    } else if (cmd === '-curestatus') {
      const id = parseIdent(parts[2] || '');
      if (id) {
        const mon = getMonMap(id.side).get(id.nick);
        if (mon) mon.status = null;
      }
    } else if (cmd === '-mega') {
      const id = parseIdent(parts[2] || '');
      if (id) {
        const mon = getMonMap(id.side).get(id.nick);
        if (mon) mon.isMega = true;
      }
    } else if (cmd === '-weather') {
      const w = (parts[2] || '').toLowerCase();
      weather = w === 'none' || !w ? null : w;
    } else if (cmd === '-fieldstart') {
      const eff = (parts[2] || '').toLowerCase();
      if (eff.includes('trick room')) trickRoomTurns = 5;
      else if (eff.includes('terrain')) terrain = eff;
    } else if (cmd === '-fieldend') {
      const eff = (parts[2] || '').toLowerCase();
      if (eff.includes('trick room')) trickRoomTurns = 0;
      else if (eff.includes('terrain')) terrain = null;
    } else if (cmd === '-sidestart') {
      const side = (parts[2] || '').startsWith('p1') ? 'p1' : 'p2';
      const cond = (parts[3] || '').toLowerCase();
      if (cond.includes('tailwind')) {
        if (side === 'p1') p1Tailwind = 4;
        else p2Tailwind = 4;
      } else if (cond.includes('reflect') || cond.includes('light screen') || cond.includes('aurora veil')) {
        if (side === 'p1') p1Screens = Math.min(2, p1Screens + 1);
        else p2Screens = Math.min(2, p2Screens + 1);
      }
    } else if (cmd === '-sideend') {
      const side = (parts[2] || '').startsWith('p1') ? 'p1' : 'p2';
      const cond = (parts[3] || '').toLowerCase();
      if (cond.includes('tailwind')) {
        if (side === 'p1') p1Tailwind = 0;
        else p2Tailwind = 0;
      } else if (cond.includes('reflect') || cond.includes('light screen')) {
        if (side === 'p1') p1Screens = Math.max(0, p1Screens - 1);
        else p2Screens = Math.max(0, p2Screens - 1);
      }
    } else if (cmd === 'win') {
      const winPlayer = (parts[2] || '').trim();
      if (winPlayer && winPlayer === p1Player) winner = 'p1';
      else if (winPlayer && winPlayer === p2Player) winner = 'p2';
    }
  }

  const samples: ReplayTurnSample[] = [];
  if (winner) {
    const label = winner === 'p1' ? 1.0 : -1.0;
    // Emphasize higher-Elo tournament/ladder replays strongly
    const ratingWeight = rating >= 1750
      ? 1.65
      : rating >= 1650
      ? 1.35
      : rating >= 1600
      ? 1.15
      : rating >= 1550
      ? 0.95
      : 0.75;
    for (const snap of turnSnapshots) {
      samples.push({
        features: snap.features,
        entity: snap.entity,
        target: label,
        weight: Number(ratingWeight.toFixed(3)),
        turn: snap.turn,
        rating,
        source: 'replay'
      });
    }
  }

  return {
    samples,
    p1Roster,
    p2Roster,
    p1Leads,
    p2Leads,
    p1Brought: Array.from(p1Brought),
    p2Brought: Array.from(p2Brought),
    moveUsage,
    winner
  };
}

function walkReplayFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkReplayFiles(full));
    else if (entry.name.endsWith('.json')) results.push(full);
  }
  return results;
}

async function main() {
  const replaysDir = path.resolve(process.cwd(), 'data/replays');
  const datasetsDir = path.resolve(process.cwd(), 'data/datasets');
  const modelsDir = path.resolve(process.cwd(), 'data/models');
  if (!fs.existsSync(datasetsDir)) fs.mkdirSync(datasetsDir, { recursive: true });
  if (!fs.existsSync(modelsDir)) fs.mkdirSync(modelsDir, { recursive: true });

  const files = walkReplayFiles(replaysDir);
  if (files.length === 0) {
    console.log(`No replay JSON files found in ${replaysDir}. Run \`npm run ml:scrape\` first.`);
    return;
  }

  console.log(`=== Parsing ${files.length} Showdown Replays ===`);

  const priors: MetaPriors = {
    version: 1,
    generatedAt: new Date().toISOString(),
    replaysParsed: 0,
    formats: [],
    speciesLeadCounts: {},
    pairLeadCounts: {},
    backGivenLead: {},
    speciesMoveCounts: {}
  };

  const formatSet = new Set<string>();
  const allSamples: ReplayTurnSample[] = [];
  const allPreviewSamples: ReplayPreviewSample[] = [];

  const recordTeamPriors = (leads: string[], brought: string[]) => {
    for (const l of leads) {
      priors.speciesLeadCounts[l] = (priors.speciesLeadCounts[l] || 0) + 1;
    }
    if (leads.length === 2) {
      const pairKey = [...leads].sort().join('+');
      priors.pairLeadCounts[pairKey] = (priors.pairLeadCounts[pairKey] || 0) + 1;
      if (!priors.backGivenLead[pairKey]) priors.backGivenLead[pairKey] = {};
      for (const mon of brought) {
        if (!leads.includes(mon)) {
          priors.backGivenLead[pairKey][mon] = (priors.backGivenLead[pairKey][mon] || 0) + 1;
        }
      }
    }
  };

  for (const file of files) {
    try {
      const json = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (!json.log) continue;
      if (json.formatid) formatSet.add(json.formatid);

      const rating = json.rating || 1500;
      const parsed = parseShowdownReplayLog(json.log, rating);
      if (!parsed.winner) continue;

      priors.replaysParsed++;
      recordTeamPriors(parsed.p1Leads, parsed.p1Brought);
      recordTeamPriors(parsed.p2Leads, parsed.p2Brought);

      for (const mu of parsed.moveUsage) {
        if (!priors.speciesMoveCounts[mu.species]) priors.speciesMoveCounts[mu.species] = {};
        priors.speciesMoveCounts[mu.species][mu.moveId] =
          (priors.speciesMoveCounts[mu.species][mu.moveId] || 0) + 1;
      }

      allSamples.push(...parsed.samples);

      // Stage 4: Record 6v6 Team Preview imitation sample whenever full 6-mon rosters & leads are observed
      if (parsed.p1Roster.length === 6 && parsed.p2Roster.length === 6 && parsed.p1Leads.length === 2 && parsed.p2Leads.length === 2) {
        const w = rating >= 1750 ? 1.65 : rating >= 1650 ? 1.35 : rating >= 1600 ? 1.15 : 0.85;
        allPreviewSamples.push({
          p1Roster: parsed.p1Roster,
          p2Roster: parsed.p2Roster,
          p1Leads: parsed.p1Leads,
          p1Brought: parsed.p1Brought,
          p2Leads: parsed.p2Leads,
          p2Brought: parsed.p2Brought,
          winner: parsed.winner,
          rating,
          weight: w
        });
      }
    } catch {}
  }

  priors.formats = Array.from(formatSet);

  const priorsPath = path.join(modelsDir, 'meta_priors.json');
  fs.writeFileSync(priorsPath, JSON.stringify(priors, null, 2), 'utf-8');

  const datasetPath = path.join(datasetsDir, 'replays_turns.jsonl');
  const stream = allSamples.map(s => JSON.stringify({ features: s.features, target: s.target, weight: s.weight, turn: s.turn, rating: s.rating, source: s.source })).join('\n') + (allSamples.length ? '\n' : '');
  fs.writeFileSync(datasetPath, stream, 'utf-8');

  const entityDatasetPath = path.join(datasetsDir, 'replays_entity_turns.jsonl');
  const entStream = allSamples
    .filter(s => !!s.entity)
    .map(s => JSON.stringify({ entity: s.entity, target: s.target, weight: s.weight, turn: s.turn, rating: s.rating, source: 'replay' }))
    .join('\n') + (allSamples.length ? '\n' : '');
  fs.writeFileSync(entityDatasetPath, entStream, 'utf-8');

  const previewDatasetPath = path.join(datasetsDir, 'replays_preview.jsonl');
  const prevStream = allPreviewSamples.map(s => JSON.stringify(s)).join('\n') + (allPreviewSamples.length ? '\n' : '');
  fs.writeFileSync(previewDatasetPath, prevStream, 'utf-8');

  console.log(`✅ Parsed ${priors.replaysParsed} valid replays -> ${allSamples.length} turn samples, ${allPreviewSamples.length} 6v6 preview samples`);
  console.log(`   Meta Priors saved to:   ${priorsPath}`);
  console.log(`   Entity turns saved to:  ${entityDatasetPath}`);
  console.log(`   6v6 previews saved to:  ${previewDatasetPath}`);
}

if (process.argv[1] && process.argv[1].includes('parse-replays')) {
  main().catch(err => {
    console.error('Replay parser failed:', err);
    process.exit(1);
  });
}
