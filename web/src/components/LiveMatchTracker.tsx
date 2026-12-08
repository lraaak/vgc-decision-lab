import React, { useState, useEffect, useMemo } from 'react';
import {
  TeamsData,
  PokemonSetData,
  TurnLog,
  FullLeadsAnalysis,
  OpponentProfile,
  ThinkMode,
  LiveFieldState,
  LiveStateSnapshot
} from '../types';
import { PokemonSprite } from './PokemonSprite';
import { PayoffHeatmap } from './PayoffHeatmap';
import { CellInspector } from './CellInspector';
import { PokemonStatsModal } from './PokemonStatsModal';
import { getTypeColor } from '../utils/typeColors';
import {
  Swords,
  Shield,
  Zap,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  BarChart2,
  Brain,
  Flame,
  Sparkles,
  Scale,
  RotateCcw,
  Undo2,
  ArrowRight,
  Skull,
  ChevronDown,
  ChevronUp,
  ArrowLeftRight,
  ScrollText
} from 'lucide-react';

interface EditableMon {
  hpPct: number;
  status: string | null;
  boosts: Record<'atk' | 'def' | 'spa' | 'spd' | 'spe', number>;
  isMega: boolean;
  protectedLastTurn: boolean;
}

interface TurnHistoryEntry {
  turn: number;
  p1MoveLabel: string;
  p2MoveLabel: string;
  p1KOs: string[];
  p2KOs: string[];
  snapshotBefore: {
    p1Slots: [number, number, number, number];
    p2Slots: [number, number, number, number];
    p1States: Record<number, EditableMon>;
    p2States: Record<number, EditableMon>;
    field: LiveFieldState;
  };
}

interface LiveMatchTrackerProps {
  leadsAnalysis: FullLeadsAnalysis | null;
  teamsData?: TeamsData | null;
  teamsVersion?: number;
  onOpenTeamModal?: (side: 'p1' | 'p2') => void;
  p1Name: string;
  p2Name: string;
  appMode?: 'battle' | 'tech';
}

function makeDefaultMon(): EditableMon {
  return {
    hpPct: 100,
    status: null,
    boosts: { atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
    isMega: false,
    protectedLastTurn: false
  };
}

function makeInitialStates(): Record<number, EditableMon> {
  return {
    0: makeDefaultMon(),
    1: makeDefaultMon(),
    2: makeDefaultMon(),
    3: makeDefaultMon(),
    4: makeDefaultMon(),
    5: makeDefaultMon()
  };
}

function makeDefaultField(): LiveFieldState {
  return {
    turn: 1,
    weather: null,
    terrain: null,
    trickRoom: false,
    p1Tailwind: false,
    p2Tailwind: false,
    p1Reflect: false,
    p1LightScreen: false,
    p2Reflect: false,
    p2LightScreen: false
  };
}

function normalizeName(s: string): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

const STAT_KEYS: Array<{ key: 'atk' | 'spa' | 'spe' | 'def' | 'spd'; label: string }> = [
  { key: 'atk', label: 'Atk' },
  { key: 'spa', label: 'SpA' },
  { key: 'spe', label: 'Spe' },
  { key: 'def', label: 'Def' },
  { key: 'spd', label: 'SpD' }
];

export const LiveMatchTracker: React.FC<LiveMatchTrackerProps> = ({
  leadsAnalysis,
  teamsData: teamsDataProp,
  teamsVersion = 0,
  onOpenTeamModal,
  p1Name,
  p2Name,
  appMode = 'battle'
}) => {
  const [localTeamsData, setLocalTeamsData] = useState<TeamsData | null>(null);
  const teamsData = teamsDataProp ?? localTeamsData;
  const [inspectingMon, setInspectingMon] = useState<PokemonSetData | null>(null);

  // [Active 1, Active 2, Bench 1, Bench 2] (0..5 indices into roster)
  const [p1Slots, setP1Slots] = useState<[number, number, number, number]>([0, 1, 2, 3]);
  const [p2Slots, setP2Slots] = useState<[number, number, number, number]>([0, 1, 2, 3]);

  // Per-Pokémon editable live states
  const [p1States, setP1States] = useState<Record<number, EditableMon>>(makeInitialStates);
  const [p2States, setP2States] = useState<Record<number, EditableMon>>(makeInitialStates);
  const [field, setField] = useState<LiveFieldState>(makeDefaultField);

  // Opponent playstyle + think mode
  const [opponentProfile, setOpponentProfile] = useState<OpponentProfile>('nash');
  const [thinkMode, setThinkMode] = useState<ThinkMode>('fast');

  // Legal moves for current turn (returned by engine)
  const [legalP1, setLegalP1] = useState<{ id: string; label: string }[]>([]);
  const [legalP2, setLegalP2] = useState<{ id: string; label: string }[]>([]);
  const [selectedP1Move, setSelectedP1Move] = useState<string>('');
  const [selectedP2Move, setSelectedP2Move] = useState<string>('');

  // History + calculation results
  const [history, setHistory] = useState<TurnHistoryEntry[]>([]);
  const [turnLog, setTurnLog] = useState<TurnLog | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ i: number; j: number }>({ i: 0, j: 0 });
  const [showAllPlays, setShowAllPlays] = useState<boolean>(false);
  const [busy, setBusy] = useState<'idle' | 'solving' | 'stepping'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (teamsDataProp) return;
    fetch('/teams_data.json')
      .then(res => res.json())
      .then((data: TeamsData) => setLocalTeamsData(data))
      .catch(() => {});
  }, [teamsDataProp]);

  const p1Roster = useMemo(
    () =>
      teamsData?.p1?.length
        ? teamsData.p1.map(m => m.name || m.species)
        : leadsAnalysis?.p1Roster || ['Gholdengo', 'Excadrill', 'Tyranitar', 'Staraptor', 'Sinistcha', 'Milotic'],
    [teamsData, leadsAnalysis]
  );
  const p2Roster = useMemo(
    () =>
      teamsData?.p2?.length
        ? teamsData.p2.map(m => m.name || m.species)
        : leadsAnalysis?.p2Roster || ['Floette-Mega', 'Kingambit', 'Basculegion', 'Rillaboom', 'Salamence', 'Sneasler'],
    [teamsData, leadsAnalysis]
  );

  // Cleanly reset tracker & reload legal moves whenever the user uploads/switches Pokepastes
  useEffect(() => {
    if (teamsVersion === 0) return;
    setP1Slots([0, 1, 2, 3]);
    setP2Slots([0, 1, 2, 3]);
    setP1States(makeInitialStates());
    setP2States(makeInitialStates());
    setField(makeDefaultField());
    setHistory([]);
    setTurnLog(null);
    setLegalP1([]);
    setLegalP2([]);
  }, [teamsVersion]);

  const buildOrderString = (slots: [number, number, number, number]) =>
    `${slots[0] + 1}${slots[1] + 1}${slots[2] + 1}${slots[3] + 1}`;

  const buildOverridesPayload = (
    curP1Slots = p1Slots,
    curP2Slots = p2Slots,
    curP1States = p1States,
    curP2States = p2States,
    curField = field
  ) => ({
    p1Pokemon: curP1Slots.map(idx => {
      const st = curP1States[idx] || makeDefaultMon();
      return {
        species: p1Roster[idx],
        hpPct: st.hpPct,
        status: st.status,
        boosts: st.boosts,
        isMega: st.isMega,
        protectedLastTurn: st.protectedLastTurn
      };
    }),
    p2Pokemon: curP2Slots.map(idx => {
      const st = curP2States[idx] || makeDefaultMon();
      return {
        species: p2Roster[idx],
        hpPct: st.hpPct,
        status: st.status,
        boosts: st.boosts,
        isMega: st.isMega,
        protectedLastTurn: st.protectedLastTurn
      };
    }),
    field: curField
  });

  // Sync UI state from a LiveStateSnapshot returned by Showdown
  const syncFromLiveSnapshot = (snap: LiveStateSnapshot) => {
    setLegalP1(snap.legalP1Actions || []);
    setLegalP2(snap.legalP2Actions || []);
    if (snap.legalP1Actions?.length > 0) setSelectedP1Move(snap.legalP1Actions[0].id);
    if (snap.legalP2Actions?.length > 0) setSelectedP2Move(snap.legalP2Actions[0].id);

    const findRosterIdx = (roster: string[], name: string, baseSpecies: string) => {
      const n1 = normalizeName(name);
      const n2 = normalizeName(baseSpecies);
      const found = roster.findIndex(r => {
        const nr = normalizeName(r);
        return nr === n1 || nr === n2 || nr.startsWith(n2) || n2.startsWith(nr);
      });
      return found >= 0 ? found : -1;
    };

    const syncSide = (
      teamSnap: LiveStateSnapshot['p1Team'],
      roster: string[],
      prevSlots: [number, number, number, number],
      prevStates: Record<number, EditableMon>
    ): { slots: [number, number, number, number]; states: Record<number, EditableMon> } => {
      const nextStates = { ...prevStates };
      let active0 = -1;
      let active1 = -1;
      const benchList: number[] = [];

      for (const mon of teamSnap) {
        const rIdx = findRosterIdx(roster, mon.name, mon.baseSpecies);
        if (rIdx < 0) continue;
        nextStates[rIdx] = {
          hpPct: mon.fainted ? 0 : mon.hpPct,
          status: mon.status,
          boosts: { ...mon.boosts },
          isMega: mon.isMega,
          protectedLastTurn: mon.protectedLastTurn
        };
        if (mon.activeSlot === 0) active0 = rIdx;
        else if (mon.activeSlot === 1) active1 = rIdx;
        else benchList.push(rIdx);
      }

      const ordered: number[] = [];
      if (active0 >= 0) ordered.push(active0);
      if (active1 >= 0 && !ordered.includes(active1)) ordered.push(active1);
      for (const b of benchList) {
        if (!ordered.includes(b)) ordered.push(b);
      }
      for (const prev of prevSlots) {
        if (ordered.length >= 4) break;
        if (!ordered.includes(prev)) ordered.push(prev);
      }

      return {
        slots: [ordered[0] ?? 0, ordered[1] ?? 1, ordered[2] ?? 2, ordered[3] ?? 3],
        states: nextStates
      };
    };

    const syncedP1 = syncSide(snap.p1Team, p1Roster, p1Slots, p1States);
    const syncedP2 = syncSide(snap.p2Team, p2Roster, p2Slots, p2States);

    setP1Slots(syncedP1.slots);
    setP1States(syncedP1.states);
    setP2Slots(syncedP2.slots);
    setP2States(syncedP2.states);
    setField(snap.field);
  };

  // Load initial legal moves on mount AND whenever a new Pokepaste is uploaded
  useEffect(() => {
    const slots: [number, number, number, number] = teamsVersion > 0 ? [0, 1, 2, 3] : p1Slots;
    const oppSlots: [number, number, number, number] = teamsVersion > 0 ? [0, 1, 2, 3] : p2Slots;
    fetch('/api/live-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'init',
        p1Order: buildOrderString(slots),
        p2Order: buildOrderString(oppSlots),
        stateOverrides: teamsVersion > 0 ? undefined : buildOverridesPayload()
      })
    })
      .then(r => (r.ok ? r.json() : null))
      .then((data: TurnLog | null) => {
        if (data?.liveState) {
          setLegalP1(data.liveState.legalP1Actions || []);
          setLegalP2(data.liveState.legalP2Actions || []);
          if (data.liveState.legalP1Actions?.length) setSelectedP1Move(data.liveState.legalP1Actions[0].id);
          if (data.liveState.legalP2Actions?.length) setSelectedP2Move(data.liveState.legalP2Actions[0].id);
        }
      })
      .catch(() => {});
  }, [teamsVersion]);

  // Refresh legal move lists whenever active slots change
  const refreshLegalMoves = async (
    nextP1Slots: [number, number, number, number],
    nextP2Slots: [number, number, number, number],
    nextP1States = p1States,
    nextP2States = p2States,
    nextField = field
  ) => {
    try {
      const res = await fetch('/api/live-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'init',
          p1Order: buildOrderString(nextP1Slots),
          p2Order: buildOrderString(nextP2Slots),
          stateOverrides: buildOverridesPayload(nextP1Slots, nextP2Slots, nextP1States, nextP2States, nextField)
        })
      });
      if (!res.ok) return;
      const data: TurnLog = await res.json();
      if (data.liveState) {
        setLegalP1(data.liveState.legalP1Actions || []);
        setLegalP2(data.liveState.legalP2Actions || []);
        if (data.liveState.legalP1Actions?.length) setSelectedP1Move(data.liveState.legalP1Actions[0].id);
        if (data.liveState.legalP2Actions?.length) setSelectedP2Move(data.liveState.legalP2Actions[0].id);
      }
    } catch {}
  };

  // Analyze the EXACT current board state
  const handleAnalyzeTurn = async () => {
    setBusy('solving');
    setErrorMsg(null);
    try {
      const res = await fetch('/api/live-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'solve',
          p1Order: buildOrderString(p1Slots),
          p2Order: buildOrderString(p2Slots),
          opponentProfile,
          thinkMode,
          stateOverrides: buildOverridesPayload()
        })
      });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const j = await res.json();
          if (j?.error) msg = j.error;
        } catch {}
        throw new Error(msg);
      }
      const data: TurnLog = await res.json();
      setTurnLog(data);
      setSelectedCell({ i: data.chosenP1Index || 0, j: data.chosenP2Index || 0 });
      if (data.liveState) {
        setLegalP1(data.liveState.legalP1Actions || []);
        setLegalP2(data.liveState.legalP2Actions || []);
      }
      // Pre-select recommended move in the "What happened" picker for fast 1-click stepping
      const recP1 = data.p1Actions[data.chosenP1Index]?.id;
      const recP2 = data.p2Actions[data.chosenP2Index]?.id;
      if (recP1) setSelectedP1Move(recP1);
      if (recP2) setSelectedP2Move(recP2);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not analyze turn. Make sure `npm run dev` is running.');
    } finally {
      setBusy('idle');
    }
  };

  // Execute the moves that actually happened this turn in Showdown & advance to Turn N+1
  const handleSimulateStep = async () => {
    if (!selectedP1Move || !selectedP2Move) {
      setErrorMsg('Please select both your move and the opponent move first.');
      return;
    }

    setBusy('stepping');
    setErrorMsg(null);

    const prevSnapshot = {
      p1Slots: [...p1Slots] as [number, number, number, number],
      p2Slots: [...p2Slots] as [number, number, number, number],
      p1States: JSON.parse(JSON.stringify(p1States)),
      p2States: JSON.parse(JSON.stringify(p2States)),
      field: { ...field }
    };

    const p1Label = legalP1.find(a => a.id === selectedP1Move)?.label || selectedP1Move;
    const p2Label = legalP2.find(a => a.id === selectedP2Move)?.label || selectedP2Move;

    try {
      const res = await fetch('/api/live-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'step',
          p1Order: buildOrderString(p1Slots),
          p2Order: buildOrderString(p2Slots),
          stateOverrides: buildOverridesPayload(),
          stepMoves: {
            p1Choice: selectedP1Move,
            p2Choice: selectedP2Move
          }
        })
      });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const j = await res.json();
          if (j?.error) msg = j.error;
        } catch {}
        throw new Error(msg);
      }

      const data: TurnLog = await res.json();
      setHistory(prev => [
        ...prev,
        {
          turn: field.turn,
          p1MoveLabel: p1Label,
          p2MoveLabel: p2Label,
          p1KOs: data.stepEvents?.p1KOs || [],
          p2KOs: data.stepEvents?.p2KOs || [],
          snapshotBefore: prevSnapshot
        }
      ]);

      if (data.liveState) {
        syncFromLiveSnapshot(data.liveState);
      }
      setTurnLog(null); // Clear old turn's recommendation so user clicks Analyze for the new turn
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to step turn.');
    } finally {
      setBusy('idle');
    }
  };

  // Manual next turn (when user already adjusted HP/switches manually without simulating moves)
  const handleManualNextTurn = () => {
    const prevSnapshot = {
      p1Slots: [...p1Slots] as [number, number, number, number],
      p2Slots: [...p2Slots] as [number, number, number, number],
      p1States: JSON.parse(JSON.stringify(p1States)),
      p2States: JSON.parse(JSON.stringify(p2States)),
      field: { ...field }
    };
    const nextField = { ...field, turn: field.turn + 1 };
    setHistory(prev => [
      ...prev,
      {
        turn: field.turn,
        p1MoveLabel: 'Manual board update',
        p2MoveLabel: 'Manual board update',
        p1KOs: [],
        p2KOs: [],
        snapshotBefore: prevSnapshot
      }
    ]);
    setField(nextField);
    setTurnLog(null);
    refreshLegalMoves(p1Slots, p2Slots, p1States, p2States, nextField);
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const last = history[history.length - 1];
    setHistory(prev => prev.slice(0, -1));
    setP1Slots(last.snapshotBefore.p1Slots);
    setP2Slots(last.snapshotBefore.p2Slots);
    setP1States(last.snapshotBefore.p1States);
    setP2States(last.snapshotBefore.p2States);
    setField(last.snapshotBefore.field);
    setTurnLog(null);
    refreshLegalMoves(
      last.snapshotBefore.p1Slots,
      last.snapshotBefore.p2Slots,
      last.snapshotBefore.p1States,
      last.snapshotBefore.p2States,
      last.snapshotBefore.field
    );
  };

  const handleResetMatch = () => {
    const s1: [number, number, number, number] = [0, 1, 2, 3];
    const s2: [number, number, number, number] = [0, 1, 2, 3];
    const st1 = makeInitialStates();
    const st2 = makeInitialStates();
    const f = makeDefaultField();
    setP1Slots(s1);
    setP2Slots(s2);
    setP1States(st1);
    setP2States(st2);
    setField(f);
    setHistory([]);
    setTurnLog(null);
    setErrorMsg(null);
    refreshLegalMoves(s1, s2, st1, st2, f);
  };

  // Helpers to update a specific Pokémon's live state
  const updateMon = (side: 'p1' | 'p2', rosterIdx: number, patch: Partial<EditableMon>) => {
    const setter = side === 'p1' ? setP1States : setP2States;
    setter(prev => ({
      ...prev,
      [rosterIdx]: { ...(prev[rosterIdx] || makeDefaultMon()), ...patch }
    }));
  };

  const bumpBoost = (
    side: 'p1' | 'p2',
    rosterIdx: number,
    stat: 'atk' | 'def' | 'spa' | 'spd' | 'spe',
    delta: number
  ) => {
    const setter = side === 'p1' ? setP1States : setP2States;
    setter(prev => {
      const cur = prev[rosterIdx] || makeDefaultMon();
      const nextVal = Math.max(-6, Math.min(6, (cur.boosts[stat] || 0) + delta));
      return {
        ...prev,
        [rosterIdx]: { ...cur, boosts: { ...cur.boosts, [stat]: nextVal } }
      };
    });
  };

  // Assign a roster Pokémon into slotPosition (0=Active1, 1=Active2, 2=Bench1, 3=Bench2)
  const changeSlotPokemon = (side: 'p1' | 'p2', slotPos: 0 | 1 | 2 | 3, newRosterIdx: number) => {
    const curSlots = side === 'p1' ? p1Slots : p2Slots;
    const nextSlots = [...curSlots] as [number, number, number, number];
    const existingPos = nextSlots.indexOf(newRosterIdx);
    if (existingPos === slotPos) return;
    if (existingPos >= 0) {
      nextSlots[existingPos] = nextSlots[slotPos];
    }
    nextSlots[slotPos] = newRosterIdx;

    if (side === 'p1') {
      setP1Slots(nextSlots);
      refreshLegalMoves(nextSlots, p2Slots);
    } else {
      setP2Slots(nextSlots);
      refreshLegalMoves(p1Slots, nextSlots);
    }
  };

  // Helper to render one Active Pokémon Editor Card
  const renderActiveCard = (side: 'p1' | 'p2', slotPos: 0 | 1) => {
    const slots = side === 'p1' ? p1Slots : p2Slots;
    const states = side === 'p1' ? p1States : p2States;
    const roster = side === 'p1' ? p1Roster : p2Roster;
    const teamMeta = side === 'p1' ? teamsData?.p1 : teamsData?.p2;

    const rIdx = slots[slotPos];
    const monName = roster[rIdx] || `Mon ${rIdx + 1}`;
    const monData = teamMeta?.[rIdx];
    const monState = states[rIdx] || makeDefaultMon();
    const monType = getTypeColor(monData?.types?.[0]);
    const isFainted = monState.hpPct <= 0;
    const hasMegaStone =
      (monData?.item || '').toLowerCase().endsWith('ite') ||
      monName.toLowerCase().includes('mega');

    const hpBarColor =
      monState.hpPct > 50 ? 'bg-emerald-500' : monState.hpPct > 20 ? 'bg-amber-400' : 'bg-rose-500';

    return (
      <div
        key={`${side}-slot-${slotPos}`}
        className={`rounded-xl border p-3 flex flex-col gap-2.5 relative overflow-hidden transition-all ${
          isFainted
            ? 'bg-[#0b0d14] border-rose-900/50 opacity-75'
            : side === 'p1'
            ? 'bg-[#131724] border-cyan-500/30'
            : 'bg-[#18131d] border-rose-500/30'
        }`}
      >
        <div className="absolute top-0 inset-x-0 h-[3px]" style={{ backgroundColor: monType.hex }} />

        {/* Top Row: Sprite + Pokémon Picker Dropdown + Stats Button */}
        <div className="flex items-center gap-2.5 pt-0.5">
          <div className="relative shrink-0">
            <PokemonSprite
              name={monState.isMega && !monName.includes('Mega') ? `${monName}-Mega` : monName}
              isMega={monState.isMega || monName.includes('Mega')}
              className="w-11 h-11"
            />
            {isFainted && (
              <div className="absolute inset-0 bg-slate-950/70 rounded flex items-center justify-center">
                <Skull className="w-5 h-5 text-rose-500" />
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded ${
                  side === 'p1' ? 'bg-cyan-400/20 text-cyan-300' : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                Slot {slotPos + 1}
              </span>
              <select
                value={rIdx}
                onChange={e => changeSlotPokemon(side, slotPos, parseInt(e.target.value, 10))}
                className="bg-[#090b10] border border-white/[0.08] rounded-md px-1.5 py-0.5 text-xs font-bold text-white flex-1 min-w-0 focus:outline-none focus:border-amber-400/60"
                title="Switch active Pokémon"
              >
                {roster.map((name, i) => (
                  <option key={i} value={i}>
                    {name} {states[i]?.hpPct === 0 ? '(KO)' : `(${states[i]?.hpPct ?? 100}%)`}
                  </option>
                ))}
              </select>
              {monData && (
                <button
                  type="button"
                  onClick={() => setInspectingMon(monData)}
                  className="p-1 rounded-md text-slate-400 hover:text-amber-300 hover:bg-white/[0.06]"
                  title="Inspect Stats"
                >
                  <BarChart2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* HP Bar + Exact % */}
            <div className="flex items-center gap-2 mt-1.5">
              <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div className={`h-full ${hpBarColor} transition-all`} style={{ width: `${monState.hpPct}%` }} />
              </div>
              <span className={`font-mono font-bold text-xs w-10 text-right ${isFainted ? 'text-rose-400' : 'text-white'}`}>
                {isFainted ? 'KO' : `${monState.hpPct}%`}
              </span>
            </div>
          </div>
        </div>

        {/* HP Slider + Quick % Buttons */}
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={monState.hpPct}
            onChange={e => updateMon(side, rIdx, { hpPct: parseInt(e.target.value, 10) })}
            className="flex-1 accent-amber-400 cursor-pointer h-1.5"
          />
          <div className="flex items-center gap-0.5">
            {[100, 75, 50, 25, 0].map(val => (
              <button
                key={val}
                type="button"
                onClick={() => updateMon(side, rIdx, { hpPct: val })}
                className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold transition-colors ${
                  monState.hpPct === val
                    ? val === 0
                      ? 'bg-rose-500 text-white'
                      : 'bg-amber-400 text-slate-950'
                    : 'bg-white/[0.04] hover:bg-white/[0.1] text-slate-400'
                }`}
              >
                {val === 0 ? 'KO' : val}
              </button>
            ))}
          </div>
        </div>

        {/* Status + Mega + Protected Last Turn Row */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <select
            value={monState.status || ''}
            onChange={e => updateMon(side, rIdx, { status: e.target.value || null })}
            className="bg-[#090b10] border border-white/[0.08] rounded-md px-2 py-1 text-[10px] font-semibold text-slate-200 focus:outline-none"
          >
            <option value="">Healthy</option>
            <option value="brn">Burned (BRN)</option>
            <option value="par">Paralyzed (PAR)</option>
            <option value="psn">Poisoned (PSN)</option>
            <option value="tox">Badly Poisoned</option>
            <option value="slp">Asleep (SLP)</option>
          </select>

          {hasMegaStone && (
            <button
              type="button"
              onClick={() => updateMon(side, rIdx, { isMega: !monState.isMega })}
              className={`px-2 py-1 rounded-md text-[10px] font-bold border transition-all ${
                monState.isMega
                  ? 'bg-purple-500/25 text-purple-200 border-purple-400/60'
                  : 'bg-white/[0.04] text-slate-400 border-white/[0.06] hover:text-white'
              }`}
            >
              Mega
            </button>
          )}

          <button
            type="button"
            onClick={() => updateMon(side, rIdx, { protectedLastTurn: !monState.protectedLastTurn })}
            title="Toggle if this Pokémon used Protect last turn (next Protect has 33% success)"
            className={`px-2 py-1 rounded-md text-[10px] font-bold border transition-all ${
              monState.protectedLastTurn
                ? 'bg-amber-500/20 text-amber-300 border-amber-400/50'
                : 'bg-white/[0.04] text-slate-400 border-white/[0.06] hover:text-white'
            }`}
          >
            Protected Last
          </button>
        </div>

        {/* Compact Stat Stage Adjusters */}
        <div className="grid grid-cols-5 gap-1 pt-1 border-t border-white/[0.05]">
          {STAT_KEYS.map(({ key, label }) => {
            const val = monState.boosts[key] || 0;
            return (
              <div
                key={key}
                className={`rounded-md px-1 py-0.5 text-center border flex flex-col items-center ${
                  val > 0
                    ? 'bg-emerald-500/15 border-emerald-500/40'
                    : val < 0
                    ? 'bg-rose-500/15 border-rose-500/40'
                    : 'bg-[#090b10] border-white/[0.05]'
                }`}
              >
                <span className="text-[9px] text-slate-400 font-semibold">{label}</span>
                <div className="flex items-center justify-center gap-1 mt-0.5">
                  <button
                    type="button"
                    onClick={() => bumpBoost(side, rIdx, key, -1)}
                    className="w-3.5 h-3.5 rounded bg-white/[0.06] hover:bg-rose-500/40 text-[10px] leading-none text-slate-300"
                  >
                    -
                  </button>
                  <span
                    className={`font-mono text-[10px] font-bold w-4 ${
                      val > 0 ? 'text-emerald-300' : val < 0 ? 'text-rose-300' : 'text-slate-500'
                    }`}
                  >
                    {val > 0 ? `+${val}` : val}
                  </span>
                  <button
                    type="button"
                    onClick={() => bumpBoost(side, rIdx, key, 1)}
                    className="w-3.5 h-3.5 rounded bg-white/[0.06] hover:bg-emerald-500/40 text-[10px] leading-none text-slate-300"
                  >
                    +
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // Helper to render compact Bench Card
  const renderBenchCard = (side: 'p1' | 'p2', slotPos: 2 | 3) => {
    const slots = side === 'p1' ? p1Slots : p2Slots;
    const states = side === 'p1' ? p1States : p2States;
    const roster = side === 'p1' ? p1Roster : p2Roster;
    const rIdx = slots[slotPos];
    const st = states[rIdx] || makeDefaultMon();

    return (
      <div
        key={`${side}-bench-${slotPos}`}
        className={`rounded-xl border px-2.5 py-2 flex items-center gap-2 ${
          st.hpPct <= 0
            ? 'bg-[#090b10] border-rose-900/40 opacity-55'
            : 'bg-[#0c0f17] border-white/[0.06]'
        }`}
      >
        <PokemonSprite name={roster[rIdx]} isMega={roster[rIdx]?.includes('Mega')} className="w-8 h-8 shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1">
            <select
              value={rIdx}
              onChange={e => changeSlotPokemon(side, slotPos, parseInt(e.target.value, 10))}
              className="bg-transparent text-xs font-bold text-slate-200 focus:outline-none truncate max-w-[115px]"
              title="Change / reveal bench Pokémon"
            >
              {roster.map((name, i) => (
                <option key={i} value={i} className="bg-[#0e1015] text-white">
                  {name}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              max={100}
              value={st.hpPct}
              onChange={e =>
                updateMon(side, rIdx, {
                  hpPct: Math.max(0, Math.min(100, parseInt(e.target.value || '0', 10)))
                })
              }
              className="w-11 bg-[#090b10] border border-white/[0.08] rounded px-1 py-0.5 text-[10px] font-mono text-right text-slate-200"
              title="Bench HP %"
            />
            <span className="text-[10px] text-slate-500">%</span>
          </div>
          <div className="flex items-center gap-1 mt-1">
            <button
              type="button"
              onClick={() => changeSlotPokemon(side, 0, rIdx)}
              className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.12] text-[9px] font-bold text-slate-300"
              title="Swap into Active Slot 1"
            >
              → Slot 1
            </button>
            <button
              type="button"
              onClick={() => changeSlotPokemon(side, 1, rIdx)}
              className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.12] text-[9px] font-bold text-slate-300"
              title="Swap into Active Slot 2"
            >
              → Slot 2
            </button>
            <button
              type="button"
              onClick={() => updateMon(side, rIdx, { hpPct: st.hpPct === 0 ? 100 : 0 })}
              className={`px-1.5 py-0.5 rounded text-[9px] font-bold ml-auto ${
                st.hpPct === 0 ? 'bg-rose-500/30 text-rose-200' : 'bg-white/[0.04] text-slate-500 hover:text-rose-300'
              }`}
            >
              {st.hpPct === 0 ? 'Revive' : 'KO'}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const isTech = appMode === 'tech';

  return (
    <div className="flex flex-col gap-5">
      <PokemonStatsModal
        pokemon={inspectingMon}
        isOpen={!!inspectingMon}
        onClose={() => setInspectingMon(null)}
      />

      {/* Top Status + Style + Controls Bar */}
      <div className="bg-[#10131c] border border-white/[0.07] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider">
            Turn {field.turn}
          </span>
          <span className="text-xs text-slate-400 hidden sm:inline">
            Adjust real-game HP, boosts & field, or record what moves happened
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Opponent Style */}
          <div className="flex items-center bg-[#090b10] border border-white/[0.06] rounded-xl p-0.5 gap-0.5">
            {(
              [
                { id: 'nash', label: 'Pro', icon: Scale },
                { id: 'aggressive', label: 'Aggro', icon: Flame },
                { id: 'safe', label: 'Safe', icon: Shield },
                { id: 'greedy', label: 'Greedy', icon: Sparkles }
              ] as const
            ).map(opt => {
              const Icon = opt.icon;
              const active = opponentProfile === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOpponentProfile(opt.id)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all ${
                    active ? 'bg-slate-800 text-white' : 'text-slate-500 hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Fast / Deep */}
          <div className="flex items-center bg-[#090b10] border border-white/[0.06] rounded-xl p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setThinkMode('fast')}
              className={`px-2 py-1 rounded-lg font-bold flex items-center gap-1 ${
                thinkMode === 'fast' ? 'bg-slate-800 text-white' : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              <Zap className="w-3 h-3" /> Fast
            </button>
            <button
              type="button"
              onClick={() => setThinkMode('deep')}
              title="Deep: Depth-2 Nash beam + 1-turn Policy Playout"
              className={`px-2 py-1 rounded-lg font-bold flex items-center gap-1 ${
                thinkMode === 'deep'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              <Brain className="w-3 h-3" /> Deep
            </button>
            <button
              type="button"
              onClick={() => setThinkMode('ultra')}
              title="Ultra: Recursive Depth-3 Nash beam + 2-turn Policy Playouts (up to 5 turns ahead)"
              className={`px-2 py-1 rounded-lg font-bold flex items-center gap-1 ${
                thinkMode === 'ultra'
                  ? 'bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/30'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              <Sparkles className="w-3 h-3" /> Ultra
            </button>
          </div>

          <button
            type="button"
            onClick={handleUndo}
            disabled={history.length === 0}
            className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] disabled:opacity-30 text-xs text-slate-300 flex items-center gap-1"
            title="Undo last turn"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Undo</span>
          </button>

          <button
            type="button"
            onClick={handleResetMatch}
            className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-rose-500/20 text-xs text-slate-300 hover:text-rose-200 flex items-center gap-1"
            title="Reset back to Turn 1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Live Board Editor: Your Side vs Opponent Side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* YOUR SIDE */}
        <section className="bg-[#10131c] border border-white/[0.07] rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-bold text-white">Your Active Board</h2>
            </div>
            <div className="flex items-center gap-2">
              {onOpenTeamModal && (
                <button
                  type="button"
                  onClick={() => onOpenTeamModal('p1')}
                  className="px-2 py-0.5 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-[10px] font-semibold text-cyan-200"
                >
                  Change Team
                </button>
              )}
              <button
                type="button"
                onClick={() => changeSlotPokemon('p1', 0, p1Slots[1])}
                className="text-[11px] text-slate-400 hover:text-cyan-300 flex items-center gap-1"
              >
                <ArrowLeftRight className="w-3 h-3" /> Swap Slots
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {renderActiveCard('p1', 0)}
            {renderActiveCard('p1', 1)}
          </div>

          <div className="pt-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1.5">
              Your Bench
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {renderBenchCard('p1', 2)}
              {renderBenchCard('p1', 3)}
            </div>
          </div>
        </section>

        {/* OPPONENT SIDE */}
        <section className="bg-[#10131c] border border-white/[0.07] rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Swords className="w-4 h-4 text-rose-400" />
              <h2 className="text-sm font-bold text-white">Opponent Active Board</h2>
            </div>
            <div className="flex items-center gap-2">
              {onOpenTeamModal && (
                <button
                  type="button"
                  onClick={() => onOpenTeamModal('p2')}
                  className="px-2 py-0.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[10px] font-semibold text-rose-200"
                >
                  Change Team
                </button>
              )}
              <button
                type="button"
                onClick={() => changeSlotPokemon('p2', 0, p2Slots[1])}
                className="text-[11px] text-slate-400 hover:text-rose-300 flex items-center gap-1"
              >
                <ArrowLeftRight className="w-3 h-3" /> Swap Slots
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {renderActiveCard('p2', 0)}
            {renderActiveCard('p2', 1)}
          </div>

          <div className="pt-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1.5">
              Opponent Back 2 (Change dropdown as they reveal)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {renderBenchCard('p2', 2)}
              {renderBenchCard('p2', 3)}
            </div>
          </div>
        </section>
      </div>

      {/* Compact Single-Row Field Conditions Bar */}
      <div className="bg-[#10131c] border border-white/[0.07] rounded-2xl px-4 py-3 flex flex-wrap items-center gap-3 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase text-slate-500">Weather</span>
          <select
            value={field.weather || ''}
            onChange={e => setField(f => ({ ...f, weather: e.target.value || null }))}
            className="bg-[#090b10] border border-white/[0.08] rounded-lg px-2 py-1 text-xs text-slate-200"
          >
            <option value="">None</option>
            <option value="sandstorm">Sandstorm</option>
            <option value="raindance">Rain</option>
            <option value="sunnyday">Sun</option>
            <option value="snow">Snow</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase text-slate-500">Terrain</span>
          <select
            value={field.terrain || ''}
            onChange={e => setField(f => ({ ...f, terrain: e.target.value || null }))}
            className="bg-[#090b10] border border-white/[0.08] rounded-lg px-2 py-1 text-xs text-slate-200"
          >
            <option value="">None</option>
            <option value="grassyterrain">Grassy</option>
            <option value="electricterrain">Electric</option>
            <option value="psychicterrain">Psychic</option>
            <option value="mistyterrain">Misty</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap ml-auto">
          {(
            [
              { key: 'trickRoom', label: 'Trick Room', activeCls: 'bg-purple-500/25 text-purple-200 border-purple-400/50' },
              { key: 'p1Tailwind', label: 'Your Tailwind', activeCls: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50' },
              { key: 'p2Tailwind', label: 'Foe Tailwind', activeCls: 'bg-rose-500/20 text-rose-200 border-rose-400/50' },
              { key: 'p1Reflect', label: 'Reflect', activeCls: 'bg-sky-500/20 text-sky-200 border-sky-400/50' },
              { key: 'p1LightScreen', label: 'Light Screen', activeCls: 'bg-sky-500/20 text-sky-200 border-sky-400/50' }
            ] as const
          ).map(item => {
            const on = field[item.key];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setField(f => ({ ...f, [item.key]: !f[item.key] }))}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                  on
                    ? item.activeCls
                    : 'bg-[#090b10] text-slate-400 border-white/[0.06] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Action Bar: Analyze Turn OR Record Moves & Advance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Analyze CTA */}
        <div className="lg:col-span-4 bg-[#10131c] border border-amber-400/30 rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
              Step 1 — Ask the Bot
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Solves the exact board above for Turn {field.turn}.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAnalyzeTurn}
            disabled={busy !== 'idle'}
            className="w-full py-2.5 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all disabled:opacity-50"
          >
            {busy === 'solving' ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                <span>Analyzing Turn {field.turn}...</span>
              </>
            ) : (
              <>
                <Zap className="w-4 h-4 fill-slate-950" />
                <span>Analyze Turn {field.turn}</span>
              </>
            )}
          </button>
        </div>

        {/* Record What Happened & Advance to Next Turn */}
        <div className="lg:col-span-8 bg-[#10131c] border border-white/[0.07] rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                Step 2 — Feed What Happened & Advance to Turn {field.turn + 1}
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Pick the moves that actually happened to auto-update HP, stat drops & KOs (you can still adjust any HP after for crits/rolls).
              </p>
            </div>
            <button
              type="button"
              onClick={handleManualNextTurn}
              className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-[11px] text-slate-300 font-semibold"
              title="Advance turn counter without simulating moves (if you updated HP/switches manually)"
            >
              Skip to Turn {field.turn + 1} (Manual)
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
            <div className="sm:col-span-5">
              <label className="text-[10px] font-bold uppercase text-cyan-400 block mb-1">
                What You Clicked
              </label>
              <select
                value={selectedP1Move}
                onChange={e => setSelectedP1Move(e.target.value)}
                className="w-full bg-[#090b10] border border-white/[0.08] rounded-lg px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-400/60"
              >
                {legalP1.length === 0 && <option value="">Click Analyze first...</option>}
                {legalP1.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-5">
              <label className="text-[10px] font-bold uppercase text-rose-400 block mb-1">
                What Opponent Clicked
              </label>
              <select
                value={selectedP2Move}
                onChange={e => setSelectedP2Move(e.target.value)}
                className="w-full bg-[#090b10] border border-white/[0.08] rounded-lg px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-rose-400/60"
              >
                {legalP2.length === 0 && <option value="">Click Analyze first...</option>}
                {legalP2.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <button
                type="button"
                onClick={handleSimulateStep}
                disabled={busy !== 'idle' || !selectedP1Move || !selectedP2Move}
                className="w-full py-2 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase flex items-center justify-center gap-1 transition-all disabled:opacity-40"
              >
                {busy === 'stepping' ? (
                  <div className="w-3.5 h-3.5 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                ) : (
                  <>
                    <span>Apply</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Turn Analysis Results */}
      {turnLog && (
        <div className="flex flex-col gap-4">
          {/* Hero Recommendation */}
          <div className="bg-[#10131c] border border-amber-400/35 rounded-2xl p-5 shadow-xl flex flex-col gap-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-bold border border-emerald-500/30 text-[10px] uppercase tracking-wider flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    Turn {turnLog.turn} Recommendation
                  </span>
                  <span className="text-xs text-slate-400 font-mono">
                    Advantage:{' '}
                    <strong className={turnLog.gameValue >= 0 ? 'text-cyan-300' : 'text-rose-300'}>
                      {turnLog.gameValue > 0 ? `+${turnLog.gameValue.toFixed(2)}` : turnLog.gameValue.toFixed(2)}
                    </strong>
                  </span>
                  <span className="text-xs text-slate-400 font-mono">
                    • Weight:{' '}
                    <strong className="text-amber-300">
                      {((turnLog.p1Actions[turnLog.chosenP1Index || 0]?.prob || 0) * 100).toFixed(0)}%
                    </strong>
                  </span>
                  {turnLog.computeMs && (
                    <span className="text-[11px] text-slate-500 font-mono">
                      • {(turnLog.computeMs / 1000).toFixed(1)}s
                    </span>
                  )}
                  {turnLog.mlEngine?.valueActive && (
                    <span
                      title={`${turnLog.mlEngine.engineType === 'Entity-NNUE' ? 'Stage 4 Entity-NNUE' : 'Stage 3 Neural MLP'} Active — Value (${turnLog.mlEngine.valueSamples.toLocaleString()} turns)${turnLog.mlEngine.policyActive ? ` + Policy (${turnLog.mlEngine.policySamples.toLocaleString()} samples)` : ''}${turnLog.mlEngine.previewActive ? ' + 6v6 Neural Preview' : ''}${turnLog.mlEngine.metaPriorsReplays > 0 ? ` + ${turnLog.mlEngine.metaPriorsReplays} Reg M-C Replays` : ''}`}
                      className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/30 text-[10px] font-bold flex items-center gap-1"
                    >
                      <Brain className="w-3 h-3" />
                      <span>
                        {turnLog.mlEngine.engineType === 'Entity-NNUE' ? 'Entity-NNUE' : 'Neural AI'}
                        {turnLog.mlEngine.metaPriorsReplays > 0
                          ? ` · ${turnLog.mlEngine.metaPriorsReplays} Replays`
                          : ''}
                      </span>
                    </span>
                  )}
                </div>
                <h3 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                  {turnLog.p1Actions[turnLog.chosenP1Index || 0]?.label}
                </h3>
              </div>

              {turnLog.bestCounterLabel && (
                <div className="p-3 rounded-xl bg-rose-950/25 border border-rose-500/30 flex flex-col gap-0.5 max-w-xs shrink-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" />
                    Watch Out For
                  </span>
                  <span className="text-xs font-semibold text-slate-100">{turnLog.bestCounterLabel}</span>
                </div>
              )}
            </div>

            {turnLog.opponentProfile && turnLog.opponentProfile !== 'nash' && (
              <div className="pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3 flex-wrap">
                  {turnLog.exploitativeGain !== undefined && (
                    <span className="text-slate-300">
                      Exploit Gain:{' '}
                      <strong className="text-emerald-400 font-mono">
                        {turnLog.exploitativeGain >= 0 ? `+${turnLog.exploitativeGain.toFixed(2)}` : turnLog.exploitativeGain.toFixed(2)} vs Nash
                      </strong>
                    </span>
                  )}
                  {turnLog.nashRisk !== undefined && (
                    <span className="text-slate-300">
                      Risk if Pro:{' '}
                      <strong className={`font-mono ${turnLog.nashRisk >= -0.02 ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {turnLog.nashRisk >= -0.005 ? 'Safe (0.00)' : `${turnLog.nashRisk.toFixed(2)} EV`}
                      </strong>
                    </span>
                  )}
                </div>
                {turnLog.nashBestLabel && (
                  <span className="text-[11px] text-slate-400">
                    Pure Nash: <strong className="text-slate-200">{turnLog.nashBestLabel}</strong>
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Top 3 Plays */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {turnLog.p1Actions
              .map((act, origIdx) => ({ ...act, origIdx }))
              .sort((a, b) => b.prob - a.prob || (b.evLoss ?? 0) - (a.evLoss ?? 0))
              .slice(0, 3)
              .map((act, idx) => {
                const loss = act.evLoss ?? 0;
                const isBest = loss >= -0.02 || act.prob >= 0.1;
                const isInacc = !isBest && loss >= -0.1;
                return (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => setSelectedP1Move(act.id)}
                    className={`text-left p-3.5 rounded-xl border flex flex-col justify-between gap-2.5 transition-all ${
                      selectedP1Move === act.id
                        ? 'bg-[#151a27] border-cyan-400/60'
                        : 'bg-[#10131c] border-white/[0.06] hover:border-white/[0.15]'
                    }`}
                    title="Click to select this play in Step 2"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-bold uppercase text-slate-500">Option #{idx + 1}</span>
                        <span className="font-mono font-bold text-amber-300 text-xs">{(act.prob * 100).toFixed(0)}%</span>
                      </div>
                      <div className="font-bold text-sm text-white">{act.label}</div>
                    </div>
                    <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px]">
                      <span className={`font-mono font-semibold ${isBest ? 'text-emerald-400' : isInacc ? 'text-amber-400' : 'text-rose-400'}`}>
                        {loss >= -0.0005 ? '0.000 EV' : `${loss.toFixed(3)} EV`}
                      </span>
                      <span className="text-[10px] text-slate-400">Click to log →</span>
                    </div>
                  </button>
                );
              })}
          </div>

          {/* All 8 Plays EV Loss Grader */}
          <div className="bg-[#10131c] border border-white/[0.07] rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAllPlays(v => !v)}
              className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-300 hover:text-white"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>Compare All 8 Plays & Traps to Avoid</span>
              </span>
              {showAllPlays || isTech ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {(showAllPlays || isTech) && (
              <div className="px-4 pb-4 pt-2 border-t border-white/[0.06] flex flex-col gap-1.5">
                {turnLog.p1Actions
                  .map((act, origIdx) => {
                    const row = turnLog.payoffMatrix[origIdx] || [];
                    let worstCol = 0;
                    let minScore = row[0] ?? 0;
                    for (let j = 1; j < row.length; j++) {
                      if (row[j] < minScore) {
                        minScore = row[j];
                        worstCol = j;
                      }
                    }
                    return {
                      ...act,
                      origIdx,
                      loss: act.evLoss ?? 0,
                      worstCol,
                      punisher: turnLog.p2Actions[worstCol]?.label || 'Opponent Counter'
                    };
                  })
                  .sort((a, b) => b.loss - a.loss || b.prob - a.prob)
                  .map(item => {
                    const isBest = item.loss >= -0.02 || item.prob >= 0.1;
                    const isInacc = !isBest && item.loss >= -0.1;
                    return (
                      <div
                        key={item.id}
                        onClick={() => setSelectedCell({ i: item.origIdx, j: item.worstCol })}
                        className={`px-3 py-2 rounded-lg border cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                          isBest
                            ? 'bg-emerald-950/10 border-emerald-500/20'
                            : isInacc
                            ? 'bg-amber-950/10 border-amber-500/25'
                            : 'bg-rose-950/15 border-rose-500/30'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                              isBest
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : isInacc
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {isBest ? 'Best' : isInacc ? 'Inaccuracy' : 'Blunder'}
                          </span>
                          <span className="font-semibold text-slate-100 truncate">{item.label}</span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          {!isBest && (
                            <span className="text-[11px] text-slate-400 truncate max-w-[220px]">
                              Punished by <span className="text-rose-300">{item.punisher}</span>
                            </span>
                          )}
                          <span className={`font-mono font-bold w-20 text-right ${isBest ? 'text-emerald-400' : isInacc ? 'text-amber-400' : 'text-rose-400'}`}>
                            {item.loss >= -0.0005 ? '0.000 EV' : `${item.loss.toFixed(3)} EV`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          {/* Tech Mode: Matrix + Cell Inspector */}
          {isTech && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7">
                <PayoffHeatmap
                  payoffMatrix={turnLog.payoffMatrix}
                  p1Actions={turnLog.p1Actions}
                  p2Actions={turnLog.p2Actions}
                  chosenP1Index={turnLog.chosenP1Index}
                  chosenP2Index={turnLog.chosenP2Index}
                  selectedCell={selectedCell}
                  onSelectCell={(i, j) => setSelectedCell({ i, j })}
                />
              </div>
              <div className="lg:col-span-5">
                <CellInspector
                  selectedCell={selectedCell}
                  p1Action={turnLog.p1Actions[selectedCell.i]}
                  p2Action={turnLog.p2Actions[selectedCell.j]}
                  summary={turnLog.cellSummaries?.[selectedCell.i]?.[selectedCell.j]}
                  isPlayed={
                    selectedCell.i === turnLog.chosenP1Index &&
                    selectedCell.j === turnLog.chosenP2Index
                  }
                  p1Name={p1Name}
                  p2Name={p2Name}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Live Turn-by-Turn History Log */}
      {history.length > 0 && (
        <div className="bg-[#10131c] border border-white/[0.07] rounded-2xl p-4 flex flex-col gap-2.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
            <ScrollText className="w-4 h-4 text-emerald-400" />
            <span>Match Log ({history.length} {history.length === 1 ? 'Turn' : 'Turns'} Played)</span>
          </div>
          <div className="flex flex-col gap-1.5">
            {history.map((h, i) => (
              <div
                key={i}
                className="bg-[#090b10] border border-white/[0.05] rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono font-bold text-amber-300">T{h.turn}</span>
                  <span className="text-cyan-300 font-semibold">{h.p1MoveLabel}</span>
                  <span className="text-slate-600">vs</span>
                  <span className="text-rose-300 font-semibold">{h.p2MoveLabel}</span>
                </div>
                {(h.p1KOs.length > 0 || h.p2KOs.length > 0) && (
                  <div className="flex items-center gap-1.5">
                    {h.p1KOs.map((k, idx) => (
                      <span key={`p1-${idx}`} className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold">
                        💀 P1 {k}
                      </span>
                    ))}
                    {h.p2KOs.map((k, idx) => (
                      <span key={`p2-${idx}`} className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[10px] font-bold">
                        💀 P2 {k}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
