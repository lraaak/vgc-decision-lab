import React, { useState, useEffect, useMemo } from 'react';
import {
  TeamsData,
  PokemonSetData,
  TurnLog,
  FullLeadsAnalysis,
  FullTeamPreviewAdvice,
  OpponentProfile,
  ThinkMode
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
  ChevronDown,
  ChevronUp,
  ArrowLeftRight,
  Brain,
  Flame,
  Sparkles,
  Scale
} from 'lucide-react';

interface LiveBattleAssistantProps {
  leadsAnalysis: FullLeadsAnalysis | null;
  teamsData?: TeamsData | null;
  teamsVersion?: number;
  onOpenTeamModal?: (side: 'p1' | 'p2') => void;
  p1Name: string;
  p2Name: string;
  appMode?: 'battle' | 'tech';
}

export const LiveBattleAssistant: React.FC<LiveBattleAssistantProps> = ({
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
  const [showAllPlays, setShowAllPlays] = useState<boolean>(false);
  const [inspectingMon, setInspectingMon] = useState<PokemonSetData | null>(null);

  // P1 Brings: 2 Leads + 2 Bench
  const [p1Lead1, setP1Lead1] = useState<number>(0);
  const [p1Lead2, setP1Lead2] = useState<number>(1);
  const [p1Bench1, setP1Bench1] = useState<number>(2);
  const [p1Bench2, setP1Bench2] = useState<number>(3);

  // P2 Brings: 2 Visible Leads
  const [p2Lead1, setP2Lead1] = useState<number>(0);
  const [p2Lead2, setP2Lead2] = useState<number>(1);

  // Opponent playstyle modeling (#6) & Think Depth
  const [opponentProfile, setOpponentProfile] = useState<OpponentProfile>('nash');
  const [thinkMode, setThinkMode] = useState<ThinkMode>('deep');

  // Calculation state
  const [calculating, setCalculating] = useState<boolean>(false);
  const [turnLog, setTurnLog] = useState<TurnLog | null>(null);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ i: number; j: number }>({ i: 0, j: 0 });

  // Stage 4: Instant 6v6 Neural Team Preview ("Best 4 to Bring")
  const [previewAdvice, setPreviewAdvice] = useState<FullTeamPreviewAdvice | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewOpen, setPreviewOpen] = useState<boolean>(true);

  const fetchTeamPreview = async () => {
    setPreviewLoading(true);
    try {
      const res = await fetch('/api/team-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topK: 3 })
      });
      if (res.ok) {
        const data: FullTeamPreviewAdvice = await res.json();
        setPreviewAdvice(data);
      }
    } catch (err) {
      console.warn('Team preview request failed:', err);
    } finally {
      setPreviewLoading(false);
    }
  };

  useEffect(() => {
    fetchTeamPreview();
  }, [teamsVersion]);

  useEffect(() => {
    if (teamsDataProp) return;
    fetch('/teams_data.json')
      .then(res => res.json())
      .then((data: TeamsData) => setLocalTeamsData(data))
      .catch(err => console.error('Failed to load teams_data.json:', err));
  }, [teamsDataProp]);

  // Reset slot selections & re-solve cleanly whenever the user uploads/switches Pokepastes
  useEffect(() => {
    if (teamsVersion === 0) return;
    setP1Lead1(0);
    setP1Lead2(1);
    setP1Bench1(2);
    setP1Bench2(3);
    setP2Lead1(0);
    setP2Lead2(1);
    setTurnLog(null);
  }, [teamsVersion]);

  const p1OrderString = useMemo(
    () => `${p1Lead1 + 1}${p1Lead2 + 1}${p1Bench1 + 1}${p1Bench2 + 1}`,
    [p1Lead1, p1Lead2, p1Bench1, p1Bench2]
  );

  const p2OrderString = useMemo(() => {
    const chosen = new Set([p2Lead1, p2Lead2]);
    const rest = [0, 1, 2, 3, 4, 5].filter(i => !chosen.has(i));
    return `${p2Lead1 + 1}${p2Lead2 + 1}${rest[0] + 1}${rest[1] + 1}`;
  }, [p2Lead1, p2Lead2]);

  const assignP1Slot = (monIdx: number, targetSlot: 'lead1' | 'lead2' | 'bench1' | 'bench2') => {
    const currentSlot =
      p1Lead1 === monIdx ? 'lead1' :
      p1Lead2 === monIdx ? 'lead2' :
      p1Bench1 === monIdx ? 'bench1' :
      p1Bench2 === monIdx ? 'bench2' : null;

    if (currentSlot === targetSlot) return;

    const displacedMon =
      targetSlot === 'lead1' ? p1Lead1 :
      targetSlot === 'lead2' ? p1Lead2 :
      targetSlot === 'bench1' ? p1Bench1 : p1Bench2;

    if (targetSlot === 'lead1') setP1Lead1(monIdx);
    else if (targetSlot === 'lead2') setP1Lead2(monIdx);
    else if (targetSlot === 'bench1') setP1Bench1(monIdx);
    else if (targetSlot === 'bench2') setP1Bench2(monIdx);

    if (currentSlot) {
      if (currentSlot === 'lead1') setP1Lead1(displacedMon);
      else if (currentSlot === 'lead2') setP1Lead2(displacedMon);
      else if (currentSlot === 'bench1') setP1Bench1(displacedMon);
      else if (currentSlot === 'bench2') setP1Bench2(displacedMon);
    }
  };

  const swapP1Leads = () => {
    setP1Lead1(p1Lead2);
    setP1Lead2(p1Lead1);
  };

  const swapP1LeadsWithBench = () => {
    const [l1, l2] = [p1Lead1, p1Lead2];
    setP1Lead1(p1Bench1);
    setP1Lead2(p1Bench2);
    setP1Bench1(l1);
    setP1Bench2(l2);
  };

  const assignP2Slot = (monIdx: number, targetSlot: 'lead1' | 'lead2') => {
    if (targetSlot === 'lead1' && p2Lead1 === monIdx) return;
    if (targetSlot === 'lead2' && p2Lead2 === monIdx) return;

    if (targetSlot === 'lead1') {
      if (p2Lead2 === monIdx) setP2Lead2(p2Lead1);
      setP2Lead1(monIdx);
    } else {
      if (p2Lead1 === monIdx) setP2Lead1(p2Lead2);
      setP2Lead2(monIdx);
    }
  };

  const swapP2Leads = () => {
    setP2Lead1(p2Lead2);
    setP2Lead2(p2Lead1);
  };

  const applyPreset = (p1Indices: [number, number], p2Indices?: [number, number]) => {
    setP1Lead1(p1Indices[0]);
    setP1Lead2(p1Indices[1]);
    const p1Remaining = [0, 1, 2, 3, 4, 5].filter(i => i !== p1Indices[0] && i !== p1Indices[1]);
    setP1Bench1(p1Remaining[0]);
    setP1Bench2(p1Remaining[1]);

    if (p2Indices) {
      setP2Lead1(p2Indices[0]);
      setP2Lead2(p2Indices[1]);
    }
  };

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

  const runCalculation = async (
    overrideProfile?: OpponentProfile,
    overrideThink?: ThinkMode
  ) => {
    const activeProfile = overrideProfile ?? opponentProfile;
    const activeThink = overrideThink ?? thinkMode;

    setCalculating(true);
    setCalcError(null);

    try {
      const res = await fetch('/api/live-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          p1Order: p1OrderString,
          p2Order: p2OrderString,
          opponentProfile: activeProfile,
          thinkMode: activeThink
        })
      });

      if (!res.ok) {
        let serverMsg = `HTTP ${res.status}: ${res.statusText}`;
        try {
          const errBody = await res.json();
          if (errBody?.error) serverMsg = errBody.error;
        } catch {}
        throw new Error(serverMsg);
      }

      const data: TurnLog = await res.json();
      setTurnLog(data);
      setSelectedCell({
        i: data.chosenP1Index || 0,
        j: data.chosenP2Index || 0
      });
    } catch (err: any) {
      console.warn('Live API request failed, checking pre-simulated matches:', err);

      if (leadsAnalysis?.matches) {
        let foundMatch: TurnLog | null = null;
        for (const m of Object.values(leadsAnalysis.matches)) {
          const t = m?.turns?.[0];
          if (!t) continue;
          const p1Mons = t.boardBefore.p1Active.map(a => a.name.toLowerCase());
          const p2Mons = t.boardBefore.p2Active.map(a => a.name.toLowerCase());
          const myMatch =
            p1Mons.includes(p1Roster[p1Lead1]?.toLowerCase()) &&
            p1Mons.includes(p1Roster[p1Lead2]?.toLowerCase());
          const foeMatch =
            p2Mons.includes(p2Roster[p2Lead1]?.toLowerCase()) &&
            p2Mons.includes(p2Roster[p2Lead2]?.toLowerCase());
          if (myMatch && foeMatch) {
            foundMatch = t;
            break;
          }
        }

        if (foundMatch) {
          setTurnLog(foundMatch);
          setSelectedCell({
            i: foundMatch.chosenP1Index || 0,
            j: foundMatch.chosenP2Index || 0
          });
          setCalcError('Loaded from cached lead simulation (start `npm run dev` for custom live combos).');
          return;
        }
      }

      setCalcError(err?.message || 'Could not connect to /api/live-turn. Make sure `npm run dev` is running.');
    } finally {
      setCalculating(false);
    }
  };

  useEffect(() => {
    if (!turnLog && !calculating) {
      runCalculation('nash', 'fast');
    }
  }, []);

  const isTech = appMode === 'tech';

  return (
    <div className="flex flex-col gap-6">
      <PokemonStatsModal
        pokemon={inspectingMon}
        isOpen={!!inspectingMon}
        onClose={() => setInspectingMon(null)}
      />

      {/* Stage 4: 6v6 Team Preview — Best 4 to Bring Card */}
      <section className="bg-[#10131c] border border-indigo-500/25 rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <Brain className="w-4 h-4 text-indigo-400" />
            <h2 className="font-bold text-sm text-white">6v6 Team Preview — Best 4 to Bring</h2>
            {previewAdvice && (
              <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/30 text-[10px] font-bold">
                {previewAdvice.usedNeuralModel ? 'Neural 6v6 Preview' : 'Matchup + Priors'}
                {previewAdvice.computeMs !== undefined ? ` · ${previewAdvice.computeMs}ms` : ''}
              </span>
            )}
            <span className="text-[11px] text-slate-500">
              Ranks all 90 possible (2 Leads + 2 Back) plans against their full 6
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={fetchTeamPreview}
              disabled={previewLoading}
              className="px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-[11px] font-semibold text-indigo-200 transition-colors disabled:opacity-50"
            >
              {previewLoading ? 'Scoring...' : 'Refresh'}
            </button>
            <button
              type="button"
              onClick={() => setPreviewOpen(v => !v)}
              className="p-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-slate-300"
              title={previewOpen ? 'Collapse 6v6 Preview' : 'Expand 6v6 Preview'}
            >
              {previewOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {previewOpen && (
          previewAdvice && previewAdvice.p1Recommendations.length > 0 ? (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
              {/* Top 3 Recommended Brings for Your Team */}
              <div className="xl:col-span-8 grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {previewAdvice.p1Recommendations.map((plan, idx) => {
                  const isActiveBring =
                    p1Lead1 === plan.leadIndices[0] &&
                    p1Lead2 === plan.leadIndices[1] &&
                    p1Bench1 === plan.backIndices[0] &&
                    p1Bench2 === plan.backIndices[1];

                  return (
                    <div
                      key={plan.order}
                      className={`rounded-xl p-3 border flex flex-col justify-between gap-2.5 transition-all ${
                        idx === 0
                          ? 'bg-indigo-950/25 border-indigo-400/40'
                          : 'bg-[#090b10] border-white/[0.07]'
                      }`}
                    >
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-1">
                          <span className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full ${
                            idx === 0
                              ? 'bg-amber-400/20 text-amber-300 border border-amber-400/40'
                              : 'bg-white/[0.06] text-slate-300'
                          }`}>
                            #{idx + 1} Bring Plan
                          </span>
                          <span className="text-xs font-mono font-bold text-indigo-300">
                            {(plan.confidence * 100).toFixed(0)}%
                          </span>
                        </div>

                        {/* Leads row */}
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">Leads</span>
                          <div className="flex items-center gap-2">
                            {plan.leadNames.map(sp => (
                              <div key={sp} className="flex items-center gap-1 bg-white/[0.04] rounded-lg px-1.5 py-1 min-w-0">
                                <PokemonSprite name={sp} className="w-6 h-6 shrink-0" />
                                <span className="text-[11px] font-bold text-white truncate">{sp}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Bench row */}
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Back 2</span>
                          <div className="flex items-center gap-2">
                            {plan.backNames.map(sp => (
                              <div key={sp} className="flex items-center gap-1 bg-white/[0.03] rounded-lg px-1.5 py-0.5 min-w-0">
                                <PokemonSprite name={sp} className="w-6 h-6 shrink-0" />
                                <span className="text-[11px] text-slate-300 truncate">{sp}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Reasons */}
                        {plan.reasons.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {plan.reasons.slice(0, 3).map(r => (
                              <span
                                key={r}
                                className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-slate-300"
                              >
                                {r}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setP1Lead1(plan.leadIndices[0]);
                          setP1Lead2(plan.leadIndices[1]);
                          setP1Bench1(plan.backIndices[0]);
                          setP1Bench2(plan.backIndices[1]);
                        }}
                        className={`w-full py-1.5 rounded-lg text-[11px] font-bold transition-all ${
                          isActiveBring
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-400/35'
                        }`}
                      >
                        {isActiveBring ? 'Applied to Lineup' : 'Apply Bring (Leads + Back)'}
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Opponent's Most Likely Leads Against Your 6 */}
              <div className="xl:col-span-4 bg-[#090b10] border border-rose-500/20 rounded-xl p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-rose-400">
                    Likely Opponent Leads vs Your 6
                  </span>
                  <span className="text-[10px] text-slate-500">Click to test</span>
                </div>
                <div className="flex flex-col gap-1.5">
                  {previewAdvice.p2PredictedLeads.map((foe, idx) => (
                    <button
                      key={foe.order}
                      type="button"
                      onClick={() => {
                        setP2Lead1(foe.leadIndices[0]);
                        setP2Lead2(foe.leadIndices[1]);
                      }}
                      className="w-full text-left p-2 rounded-lg bg-white/[0.03] hover:bg-rose-500/15 border border-white/[0.06] hover:border-rose-400/40 flex items-center justify-between gap-2 transition-all"
                    >
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-bold text-rose-300">#{idx + 1}</span>
                          <span className="text-xs font-bold text-white truncate">
                            {foe.leadNames[0]} + {foe.leadNames[1]}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400 truncate">
                          Back: {foe.backNames[0]}, {foe.backNames[1]}
                        </span>
                      </div>
                      <span className="text-xs font-mono font-bold text-rose-300 shrink-0">
                        {(foe.confidence * 100).toFixed(0)}%
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-400 py-2">
              {previewLoading ? 'Evaluating all 90 6v6 bring combinations...' : 'Click Refresh to evaluate 6v6 Team Preview.'}
            </div>
          )
        )}
      </section>

      {/* Team Lineup Pickers (Clean, spacious, side-by-side) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* YOUR TEAM (P1) */}
        <section className="bg-[#10131c] border border-white/[0.07] rounded-2xl p-4 flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-cyan-400" />
              <h2 className="font-bold text-sm text-white">Your Team</h2>
              <span className="text-[11px] text-slate-500">Pick 2 Leads + 2 Bench</span>
            </div>
            <div className="flex items-center gap-1.5">
              {onOpenTeamModal && (
                <button
                  type="button"
                  onClick={() => onOpenTeamModal('p1')}
                  className="px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-[11px] font-semibold text-cyan-200 transition-colors"
                  title="Upload or change Your Team Pokepaste"
                >
                  Change
                </button>
              )}
              <button
                type="button"
                onClick={swapP1Leads}
                className="px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-[11px] text-slate-300 flex items-center gap-1 transition-colors"
                title="Swap Lead 1 and Lead 2"
              >
                <ArrowLeftRight className="w-3 h-3 text-cyan-400" />
                <span>Swap</span>
              </button>
              <button
                type="button"
                onClick={swapP1LeadsWithBench}
                className="px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-[11px] text-slate-300 transition-colors"
                title="Flip Leads and Bench"
              >
                Flip Bench
              </button>
            </div>
          </div>

          {/* Compact Lineup Strip */}
          <div className="flex items-center gap-2 bg-[#090b10] border border-white/[0.06] rounded-xl px-3 py-2 text-xs flex-wrap">
            <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">Leads</span>
            <span className="font-bold text-white">{p1Roster[p1Lead1]}</span>
            <span className="text-slate-600">+</span>
            <span className="font-bold text-white">{p1Roster[p1Lead2]}</span>
            <span className="text-slate-700 mx-1">|</span>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Bench</span>
            <span className="text-slate-300">{p1Roster[p1Bench1]}, {p1Roster[p1Bench2]}</span>
          </div>

          {/* 6 Pokémon Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {p1Roster.map((monName, idx) => {
              const isLead1 = p1Lead1 === idx;
              const isLead2 = p1Lead2 === idx;
              const isBench1 = p1Bench1 === idx;
              const isBench2 = p1Bench2 === idx;
              const isLead = isLead1 || isLead2;
              const isBench = isBench1 || isBench2;
              const monData = teamsData?.p1?.[idx];
              const monType = getTypeColor(monData?.types?.[0]);

              return (
                <div
                  key={idx}
                  className={`rounded-xl p-2.5 border transition-all flex flex-col gap-2 relative overflow-hidden ${
                    isLead
                      ? 'bg-[#151a27] border-cyan-400/70 shadow-md'
                      : isBench
                      ? 'bg-[#121622] border-white/[0.10]'
                      : 'bg-[#0b0d14] border-white/[0.04] opacity-55 hover:opacity-100'
                  }`}
                >
                  {/* Type Color Top Line */}
                  <div className="absolute top-0 inset-x-0 h-[3px]" style={{ backgroundColor: monType.hex }} />

                  {/* Sprite + Name + Stats Icon */}
                  <div className="flex items-center gap-2 pt-0.5">
                    <PokemonSprite name={monName} isMega={monName.includes('Mega')} className="w-10 h-10 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-xs text-white truncate">{monName}</span>
                        {monData && (
                          <button
                            type="button"
                            onClick={() => setInspectingMon(monData)}
                            className="p-1 rounded-md text-slate-400 hover:text-amber-300 hover:bg-white/[0.06] transition-colors shrink-0"
                            title={`Inspect ${monName} stats & spread`}
                          >
                            <BarChart2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1 mt-0.5">
                        {monData?.types?.slice(0, 2).map((t, tIdx) => {
                          const tc = getTypeColor(t);
                          return (
                            <span key={tIdx} className="inline-flex items-center gap-1 text-[9px] font-semibold text-slate-400">
                              <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: tc.hex }} />
                              {t}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Clean 4-Button Slot Bar */}
                  <div className="grid grid-cols-4 gap-1">
                    {(['lead1', 'lead2', 'bench1', 'bench2'] as const).map((slot, sIdx) => {
                      const active =
                        (slot === 'lead1' && isLead1) ||
                        (slot === 'lead2' && isLead2) ||
                        (slot === 'bench1' && isBench1) ||
                        (slot === 'bench2' && isBench2);
                      const isLeadSlot = sIdx < 2;
                      const label = ['L1', 'L2', 'B1', 'B2'][sIdx];

                      return (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => assignP1Slot(idx, slot)}
                          className={`py-1 rounded-md text-[10px] font-bold transition-all ${
                            active
                              ? isLeadSlot
                                ? 'bg-cyan-400 text-slate-950'
                                : 'bg-slate-600 text-white'
                              : 'bg-white/[0.04] hover:bg-white/[0.09] text-slate-400 hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Subtle Presets Row */}
          {leadsAnalysis?.p1TopLeads && leadsAnalysis.p1TopLeads.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap pt-1">
              <span className="text-[10px] text-slate-500 font-semibold">Quick leads:</span>
              {leadsAnalysis.p1TopLeads.slice(0, 3).map((lead, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => applyPreset(lead.leadIndices)}
                  className="px-2 py-0.5 rounded-md bg-white/[0.03] hover:bg-cyan-500/15 hover:text-cyan-300 text-slate-400 text-[11px] border border-white/[0.06] transition-colors"
                >
                  {lead.leadNames[0]} + {lead.leadNames[1]}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* OPPONENT TEAM (P2) */}
        <section className="bg-[#10131c] border border-white/[0.07] rounded-2xl p-4 flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Swords className="w-4 h-4 text-rose-400" />
              <h2 className="font-bold text-sm text-white">Opponent Leads</h2>
              <span className="text-[11px] text-slate-500">Pick 2 Visible Leads</span>
            </div>
            <div className="flex items-center gap-1.5">
              {onOpenTeamModal && (
                <button
                  type="button"
                  onClick={() => onOpenTeamModal('p2')}
                  className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] font-semibold text-rose-200 transition-colors"
                  title="Upload or change Opponent Team Pokepaste"
                >
                  Change
                </button>
              )}
              <button
                type="button"
                onClick={swapP2Leads}
                className="px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-[11px] text-slate-300 flex items-center gap-1 transition-colors"
                title="Swap Opponent Lead 1 and Lead 2"
              >
                <ArrowLeftRight className="w-3 h-3 text-rose-400" />
                <span>Swap</span>
              </button>
            </div>
          </div>

          {/* Compact Opponent Lineup Strip */}
          <div className="flex items-center gap-2 bg-[#090b10] border border-white/[0.06] rounded-xl px-3 py-2 text-xs flex-wrap">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400">Active</span>
            <span className="font-bold text-white">{p2Roster[p2Lead1]}</span>
            <span className="text-slate-600">+</span>
            <span className="font-bold text-white">{p2Roster[p2Lead2]}</span>
            <span className="text-slate-700 mx-1">|</span>
            <span className="text-[11px] text-slate-500">Back 2 auto-inferred from OTS</span>
          </div>

          {/* 6 Opponent Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {p2Roster.map((monName, idx) => {
              const isLead1 = p2Lead1 === idx;
              const isLead2 = p2Lead2 === idx;
              const isLead = isLead1 || isLead2;
              const monData = teamsData?.p2?.[idx];
              const monType = getTypeColor(monData?.types?.[0]);

              return (
                <div
                  key={idx}
                  className={`rounded-xl p-2.5 border transition-all flex flex-col gap-2 relative overflow-hidden ${
                    isLead
                      ? 'bg-[#1a141d] border-rose-400/70 shadow-md'
                      : 'bg-[#0b0d14] border-white/[0.04] opacity-55 hover:opacity-100'
                  }`}
                >
                  <div className="absolute top-0 inset-x-0 h-[3px]" style={{ backgroundColor: monType.hex }} />

                  <div className="flex items-center gap-2 pt-0.5">
                    <PokemonSprite name={monName} isMega={monName.includes('Mega')} className="w-10 h-10 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-xs text-white truncate">{monName}</span>
                        {monData && (
                          <button
                            type="button"
                            onClick={() => setInspectingMon(monData)}
                            className="p-1 rounded-md text-slate-400 hover:text-amber-300 hover:bg-white/[0.06] transition-colors shrink-0"
                            title={`Inspect ${monName} stats & spread`}
                          >
                            <BarChart2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1 mt-0.5">
                        {monData?.types?.slice(0, 2).map((t, tIdx) => {
                          const tc = getTypeColor(t);
                          return (
                            <span key={tIdx} className="inline-flex items-center gap-1 text-[9px] font-semibold text-slate-400">
                              <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: tc.hex }} />
                              {t}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Clean 2-Button Lead Picker */}
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => assignP2Slot(idx, 'lead1')}
                      className={`py-1 rounded-md text-[10px] font-bold transition-all ${
                        isLead1
                          ? 'bg-rose-500 text-white'
                          : 'bg-white/[0.04] hover:bg-white/[0.09] text-slate-400 hover:text-white'
                      }`}
                    >
                      Lead 1
                    </button>
                    <button
                      type="button"
                      onClick={() => assignP2Slot(idx, 'lead2')}
                      className={`py-1 rounded-md text-[10px] font-bold transition-all ${
                        isLead2
                          ? 'bg-rose-500 text-white'
                          : 'bg-white/[0.04] hover:bg-white/[0.09] text-slate-400 hover:text-white'
                      }`}
                    >
                      Lead 2
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Subtle Presets Row */}
          {leadsAnalysis?.p2TopLeads && leadsAnalysis.p2TopLeads.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap pt-1">
              <span className="text-[10px] text-slate-500 font-semibold">Common leads:</span>
              {leadsAnalysis.p2TopLeads.slice(0, 3).map((lead, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => applyPreset([p1Lead1, p1Lead2], lead.leadIndices)}
                  className="px-2 py-0.5 rounded-md bg-white/[0.03] hover:bg-rose-500/15 hover:text-rose-300 text-slate-400 text-[11px] border border-white/[0.06] transition-colors"
                >
                  {lead.leadNames[0]} + {lead.leadNames[1]}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Compact Opponent Playstyle + Think Depth + Calculate Bar */}
      <div className="bg-[#10131c] border border-white/[0.07] rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        {/* Opponent Style Selector (#6 Human Playstyle Modeling) */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Opponent Style
          </span>
          <div className="flex items-center bg-[#090b10] border border-white/[0.06] rounded-xl p-0.5 gap-0.5 flex-wrap">
            {(
              [
                { id: 'nash', label: 'Pro (Nash)', icon: Scale, hint: 'Unexploitable tournament baseline' },
                { id: 'aggressive', label: 'Aggressive', icon: Flame, hint: 'Ladder attacker: favors double-ups & priority KOs' },
                { id: 'safe', label: 'Safe / Pivot', icon: Shield, hint: 'Conservative Bo3: favors Protect, Fake Out & switches' },
                { id: 'greedy', label: 'Greedy / Setup', icon: Sparkles, hint: 'Favors Calm Mind, Nasty Plot, Tailwind & Protect reads' }
              ] as const
            ).map(opt => {
              const Icon = opt.icon;
              const active = opponentProfile === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOpponentProfile(opt.id)}
                  title={opt.hint}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                    active
                      ? opt.id === 'aggressive'
                        ? 'bg-rose-500/25 text-rose-200 border border-rose-500/40'
                        : opt.id === 'safe'
                        ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                        : opt.id === 'greedy'
                        ? 'bg-purple-500/25 text-purple-200 border border-purple-500/40'
                        : 'bg-slate-800 text-white border border-white/10'
                      : 'text-slate-400 hover:text-white border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Think Mode + Calculate CTA */}
        <div className="flex items-center gap-2.5 ml-auto">
          <div className="flex items-center bg-[#090b10] border border-white/[0.06] rounded-xl p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setThinkMode('fast')}
              title="Fast (~1-2s): 3 rollouts/cell, 4×4 Depth-2 beam"
              className={`px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1 transition-all ${
                thinkMode === 'fast' ? 'bg-slate-800 text-white' : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              <Zap className="w-3 h-3" />
              <span>Fast</span>
            </button>
            <button
              type="button"
              onClick={() => setThinkMode('deep')}
              title="Deep (~8-12s): Depth-2 beam + Policy Playouts + averages 3 hidden opponent back-2 pairs"
              className={`px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1 transition-all ${
                thinkMode === 'deep'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              <Brain className="w-3 h-3" />
              <span>Deep</span>
            </button>
            <button
              type="button"
              onClick={() => setThinkMode('ultra')}
              title="Ultra (~15-25s): Recursive Depth-3 Nash Beam + 2-Turn Policy Playouts (up to 5 turns ahead!)"
              className={`px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1 transition-all ${
                thinkMode === 'ultra'
                  ? 'bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/40'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span>Ultra</span>
            </button>
          </div>

          <button
            onClick={() => runCalculation()}
            disabled={calculating}
            className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs uppercase tracking-wider shadow-lg shadow-amber-950/50 flex items-center gap-2 transition-all active:scale-[0.98] disabled:opacity-50"
          >
            {calculating ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                <span>{thinkMode === 'ultra' ? 'Ultra (Depth-3)...' : thinkMode === 'deep' ? 'Deep Thinking...' : 'Solving...'}</span>
              </>
            ) : (
              <>
                <Zap className="w-4 h-4 fill-slate-950" />
                <span>Calculate Best Play</span>
              </>
            )}
          </button>
        </div>
      </div>

      {calcError && (
        <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>{calcError}</span>
        </div>
      )}

      {/* Results Section */}
      {turnLog && (
        <div className="flex flex-col gap-5">
          {/* Hero Recommendation Card */}
          <div className="bg-[#10131c] border border-amber-400/35 rounded-2xl p-5 shadow-xl flex flex-col gap-3.5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-bold border border-emerald-500/30 text-[10px] uppercase tracking-wider flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    {turnLog.opponentProfile && turnLog.opponentProfile !== 'nash'
                      ? `Best Counter vs ${turnLog.opponentProfile}`
                      : 'Recommended Play'}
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

            {/* Nash Risk Check (shown when exploiting a non-Nash human archetype) */}
            {turnLog.opponentProfile && turnLog.opponentProfile !== 'nash' && (
              <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3 flex-wrap">
                  {turnLog.exploitativeGain !== undefined && (
                    <span className="text-slate-300">
                      Exploit Gain:{' '}
                      <strong className={turnLog.exploitativeGain >= 0 ? 'text-emerald-400 font-mono' : 'text-slate-300 font-mono'}>
                        {turnLog.exploitativeGain >= 0 ? `+${turnLog.exploitativeGain.toFixed(2)}` : turnLog.exploitativeGain.toFixed(2)} vs Nash
                      </strong>
                    </span>
                  )}
                  {turnLog.nashRisk !== undefined && (
                    <span className="text-slate-300">
                      Risk if Opponent Plays Pro:{' '}
                      <strong
                        className={`font-mono ${
                          turnLog.nashRisk >= -0.02
                            ? 'text-emerald-400'
                            : turnLog.nashRisk >= -0.10
                            ? 'text-amber-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {turnLog.nashRisk >= -0.005 ? 'Safe (0.00)' : `${turnLog.nashRisk.toFixed(2)} EV`}
                      </strong>
                    </span>
                  )}
                </div>
                {turnLog.nashBestLabel && (
                  <span className="text-[11px] text-slate-400">
                    Pure Nash prefers: <strong className="text-slate-200">{turnLog.nashBestLabel}</strong>
                  </span>
                )}
              </div>
            )}

            {/* Deep Think Hidden Back-2 Sampling Metadata */}
            {turnLog.sampledBackPairs && turnLog.sampledBackPairs.length > 1 && (
              <div className="pt-2.5 border-t border-white/[0.06] flex items-center gap-2 flex-wrap text-[11px] text-slate-400">
                <Brain className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="font-semibold text-amber-300">Deep Think</span>
                <span>• Averaged across {turnLog.sampledBackPairs.length} hidden opponent back-2s:</span>
                <span className="text-slate-300">{turnLog.sampledBackPairs.join('  ·  ')}</span>
              </div>
            )}
          </div>

          {/* Top 3 Plays (Clean, Scannable) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {turnLog.p1Actions
              .map((act, origIdx) => ({ ...act, origIdx }))
              .sort((a, b) => b.prob - a.prob || (b.evLoss ?? 0) - (a.evLoss ?? 0))
              .slice(0, 3)
              .map((act, idx) => {
                const isChosen = act.origIdx === turnLog.chosenP1Index;
                const loss = act.evLoss ?? 0;
                const isBest = loss >= -0.02 || act.prob >= 0.1;
                const isInacc = !isBest && loss >= -0.1;

                return (
                  <div
                    key={act.id}
                    className={`p-4 rounded-xl border flex flex-col justify-between gap-3 transition-all ${
                      isChosen
                        ? 'bg-[#151823] border-amber-400/50'
                        : 'bg-[#10131c] border-white/[0.06]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Option #{idx + 1}
                        </span>
                        <span className="font-mono font-bold text-amber-300 text-xs">
                          {(act.prob * 100).toFixed(0)}%
                        </span>
                      </div>
                      <h4 className="font-bold text-sm text-white leading-snug">{act.label}</h4>
                    </div>

                    <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px]">
                      <span
                        className={`font-mono font-semibold ${
                          isBest ? 'text-emerald-400' : isInacc ? 'text-amber-400' : 'text-rose-400'
                        }`}
                      >
                        {loss >= -0.0005 ? '0.000 EV' : `${loss.toFixed(3)} EV`}
                      </span>
                      <span
                        className={`font-bold text-[10px] uppercase px-1.5 py-0.5 rounded ${
                          isBest
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : isInacc
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {isBest ? 'Best' : isInacc ? 'Inaccuracy' : 'Blunder'}
                      </span>
                    </div>
                  </div>
                );
              })}
          </div>

          {/* All 8 Plays & Traps (Collapsible in Simple mode, Open in Tech mode) */}
          <div className="bg-[#10131c] border border-white/[0.07] rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAllPlays(prev => !prev)}
              className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-300 hover:text-white hover:bg-white/[0.02] transition-colors"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>Compare All 8 Plays — EV Loss & Traps to Avoid</span>
              </span>
              {showAllPlays || isTech ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {(showAllPlays || isTech) && (
              <div className="px-4 pb-4 flex flex-col gap-1.5 border-t border-white/[0.06] pt-3">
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
                    const loss = act.evLoss ?? 0;
                    return {
                      ...act,
                      origIdx,
                      loss,
                      worstCol,
                      punisher: turnLog.p2Actions[worstCol]?.label || 'Opponent Counter'
                    };
                  })
                  .sort((a, b) => b.loss - a.loss || b.prob - a.prob)
                  .map(item => {
                    const isBest = item.loss >= -0.02 || item.prob >= 0.1;
                    const isInacc = !isBest && item.loss >= -0.1;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedCell({ i: item.origIdx, j: item.worstCol })}
                        className={`w-full text-left px-3 py-2 rounded-lg border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                          isBest
                            ? 'bg-emerald-950/10 border-emerald-500/20 hover:border-emerald-500/40'
                            : isInacc
                            ? 'bg-amber-950/10 border-amber-500/25 hover:border-amber-500/50'
                            : 'bg-rose-950/15 border-rose-500/30 hover:border-rose-500/60'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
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
                            <span className="text-[11px] text-slate-400 truncate max-w-[220px]" title={item.punisher}>
                              Punished by <span className="text-rose-300">{item.punisher}</span>
                            </span>
                          )}
                          <span
                            className={`font-mono font-bold w-20 text-right ${
                              isBest ? 'text-emerald-400' : isInacc ? 'text-amber-400' : 'text-rose-400'
                            }`}
                          >
                            {item.loss >= -0.0005 ? '0.000 EV' : `${item.loss.toFixed(3)} EV`}
                          </span>
                        </div>
                      </button>
                    );
                  })}
              </div>
            )}
          </div>

          {/* Tech Mode Only: Full 8x8 Matrix + Cell Inspector */}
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
    </div>
  );
};
