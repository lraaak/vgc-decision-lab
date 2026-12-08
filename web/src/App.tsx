import React, { useState, useEffect, useCallback } from 'react';
import { MatchLog, FullLeadsAnalysis, TeamsData } from './types';
import { BoardHeader } from './components/BoardHeader';
import { PayoffHeatmap } from './components/PayoffHeatmap';
import { StrategySidebar } from './components/StrategySidebar';
import { CellInspector } from './components/CellInspector';
import { TopRecommendations } from './components/TopRecommendations';
import { LeadMatrixView } from './components/LeadMatrixView';
import { LiveBattleAssistant } from './components/LiveBattleAssistant';
import { LiveMatchTracker } from './components/LiveMatchTracker';
import { TeamUploadModal } from './components/TeamUploadModal';
import { MatchOutcomeView } from './components/MatchOutcomeView';
import { BattleTimelineView } from './components/BattleTimelineView';
import {
  Swords,
  Trophy,
  Target,
  Zap,
  Sliders,
  ScrollText,
  Sparkles,
  LayoutGrid,
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  Upload,
  Film,
  Gamepad2
} from 'lucide-react';

type PrimaryTab = 'live' | 'tracker' | 'leads' | 'replay';
type ReplaySubTab = 'story' | 'turn' | 'matrix';

export function App() {
  const [matchLog, setMatchLog] = useState<MatchLog | null>(null);
  const [leadsAnalysis, setLeadsAnalysis] = useState<FullLeadsAnalysis | null>(null);
  const [teamsData, setTeamsData] = useState<TeamsData | null>(null);
  const [selectedMatchKey, setSelectedMatchKey] = useState<string>('0_0');
  const [currentTurnIdx, setCurrentTurnIdx] = useState<number>(0);
  const [isViewingOutcome, setIsViewingOutcome] = useState<boolean>(false);
  const [selectedCell, setSelectedCell] = useState<{ i: number; j: number }>({ i: 0, j: 0 });
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [availableLogs, setAvailableLogs] = useState<string[]>(['match.json']);
  const [selectedLog, setSelectedLog] = useState<string>('match.json');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Clean 3-workspace navigation + single unified Simple/Tech mode
  const [primaryTab, setPrimaryTab] = useState<PrimaryTab>('live');
  const [replayView, setReplayView] = useState<ReplaySubTab>('story');
  const [appMode, setAppMode] = useState<'battle' | 'tech'>('battle');
  const [teamModalOpen, setTeamModalOpen] = useState<boolean>(false);
  const [teamModalSide, setTeamModalSide] = useState<'p1' | 'p2'>('p1');
  const [teamsVersion, setTeamsVersion] = useState<number>(0);
  const [simulatingLeads, setSimulatingLeads] = useState<boolean>(false);

  const openTeamModal = (side: 'p1' | 'p2' = 'p1') => {
    setTeamModalSide(side);
    setTeamModalOpen(true);
  };

  const handleTeamsUpdated = (nextTeams: TeamsData) => {
    setTeamsData(nextTeams);
    setTeamsVersion(v => v + 1);
  };

  // Detect when uploaded Pokepastes differ from the cached Lead Matchups / Match Replay JSON
  const isLeadsStale = (() => {
    if (!teamsData || !leadsAnalysis) return false;
    const norm = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const p1Cur = teamsData.p1.map(m => norm(m.name || m.species)).join(',');
    const p2Cur = teamsData.p2.map(m => norm(m.name || m.species)).join(',');
    const p1Old = (leadsAnalysis.p1Roster || []).map(norm).join(',');
    const p2Old = (leadsAnalysis.p2Roster || []).map(norm).join(',');
    return p1Cur !== p1Old || p2Cur !== p2Old;
  })();

  const handleSimulateLeads = async () => {
    setSimulatingLeads(true);
    setError(null);
    try {
      const res = await fetch('/api/simulate-leads', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `Simulation failed (HTTP ${res.status})`);
      if (data && data.matches) {
        setLeadsAnalysis(data);
        setSelectedMatchKey('0_0');
        setIsViewingOutcome(false);
        if (data.matches['0_0']) {
          setMatchLog(data.matches['0_0']);
          setCurrentTurnIdx(0);
          if (data.matches['0_0'].turns?.length > 0) {
            setSelectedCell({
              i: data.matches['0_0'].turns[0].chosenP1Index || 0,
              j: data.matches['0_0'].turns[0].chosenP2Index || 0
            });
          }
        }
      }
    } catch (err: any) {
      setError(`Could not re-simulate leads & replays: ${err?.message || 'Unknown error'}`);
    } finally {
      setSimulatingLeads(false);
    }
  };

  const loadLogFile = useCallback(async (filename: string) => {
    try {
      setLoading(true);
      setError(null);
      setIsViewingOutcome(false);
      let res = await fetch(`/api/log/${encodeURIComponent(filename)}`);
      if (!res.ok) {
        res = await fetch(`/${filename}`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      const data: MatchLog = await res.json();
      setMatchLog(data);
      setCurrentTurnIdx(0);
      if (data.turns && data.turns.length > 0) {
        setSelectedCell({
          i: data.turns[0].chosenP1Index || 0,
          j: data.turns[0].chosenP2Index || 0
        });
      }
    } catch (err: any) {
      console.error('Failed to load log:', err);
      setError(`Could not load log "${filename}". You can upload a JSON file manually.`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetch('/teams_data.json')
      .then(res => res.json())
      .then((data: TeamsData) => setTeamsData(data))
      .catch(() => {});

    fetch('/leads_analysis.json')
      .then(res => res.json())
      .then((data: FullLeadsAnalysis) => {
        if (data && data.matches) {
          setLeadsAnalysis(data);
          const defaultKey = '0_0';
          setSelectedMatchKey(defaultKey);
          if (data.matches[defaultKey]) {
            setMatchLog(data.matches[defaultKey]);
            setCurrentTurnIdx(0);
            if (data.matches[defaultKey].turns?.length > 0) {
              setSelectedCell({
                i: data.matches[defaultKey].turns[0].chosenP1Index || 0,
                j: data.matches[defaultKey].turns[0].chosenP2Index || 0
              });
            }
          }
          setLoading(false);
        }
      })
      .catch(() => {
        loadLogFile('match.json');
      });

    fetch('/api/logs')
      .then(res => res.json())
      .then((files: string[]) => {
        if (files && files.length > 0) {
          setAvailableLogs(files);
          setSelectedLog(files[0]);
        }
      })
      .catch(() => {});
  }, [loadLogFile]);

  const handleSelectLeadMatch = (matchKey: string, jumpToReplay = false) => {
    setSelectedMatchKey(matchKey);
    setIsViewingOutcome(false);
    if (leadsAnalysis && leadsAnalysis.matches[matchKey]) {
      const targetMatch = leadsAnalysis.matches[matchKey];
      setMatchLog(targetMatch);
      setCurrentTurnIdx(0);
      setIsPlaying(false);
      if (targetMatch.turns && targetMatch.turns.length > 0) {
        setSelectedCell({
          i: targetMatch.turns[0].chosenP1Index || 0,
          j: targetMatch.turns[0].chosenP2Index || 0
        });
      }
      if (jumpToReplay) {
        setPrimaryTab('replay');
        setReplayView('story');
      }
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = event => {
      try {
        const text = event.target?.result as string;
        const parsed: MatchLog = JSON.parse(text);
        setMatchLog(parsed);
        setCurrentTurnIdx(0);
        setIsViewingOutcome(false);
        if (parsed.turns && parsed.turns.length > 0) {
          setSelectedCell({
            i: parsed.turns[0].chosenP1Index || 0,
            j: parsed.turns[0].chosenP2Index || 0
          });
        }
        if (!availableLogs.includes(file.name)) {
          setAvailableLogs(prev => [file.name, ...prev]);
        }
        setSelectedLog(file.name);
        setError(null);
      } catch (err: any) {
        setError(`Failed to parse uploaded JSON file: ${err.message}`);
      }
    };
    reader.readAsText(file);
  };

  const totalTurns = matchLog ? matchLog.turns.length : 0;
  const currentTurn = matchLog?.turns?.[currentTurnIdx] || null;

  useEffect(() => {
    if (currentTurn) {
      setSelectedCell({
        i: currentTurn.chosenP1Index ?? 0,
        j: currentTurn.chosenP2Index ?? 0
      });
    }
  }, [currentTurnIdx, currentTurn]);

  const handleNext = useCallback(() => {
    if (isViewingOutcome) return;
    if (currentTurnIdx < totalTurns - 1) {
      setCurrentTurnIdx(prev => prev + 1);
    } else {
      setIsViewingOutcome(true);
      setIsPlaying(false);
    }
  }, [currentTurnIdx, totalTurns, isViewingOutcome]);

  const handlePrev = useCallback(() => {
    if (isViewingOutcome) {
      setIsViewingOutcome(false);
      return;
    }
    if (currentTurnIdx > 0) {
      setCurrentTurnIdx(prev => prev - 1);
    }
  }, [currentTurnIdx, isViewingOutcome]);

  const handleFirst = () => {
    setIsViewingOutcome(false);
    setCurrentTurnIdx(0);
  };

  const handleLast = () => {
    setIsViewingOutcome(false);
    setCurrentTurnIdx(Math.max(0, totalTurns - 1));
  };

  // Autoplay only while on Match Replay
  useEffect(() => {
    if (!isPlaying || primaryTab !== 'replay') return;
    const interval = setInterval(() => {
      handleNext();
    }, 1800);
    return () => clearInterval(interval);
  }, [isPlaying, primaryTab, handleNext]);

  // Keyboard shortcuts only when in Match Replay
  useEffect(() => {
    if (primaryTab !== 'replay') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying(prev => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [primaryTab, handleNext, handlePrev]);

  return (
    <div className="min-h-screen bg-[#090b10] text-slate-100 flex flex-col">
      {/* SINGLE Sleek Sticky Navbar */}
      <header className="sticky top-0 z-30 h-14 bg-[#0b0d14]/90 backdrop-blur-md border-b border-white/[0.06] px-4 sm:px-6 flex items-center justify-between gap-4">
        {/* Brand */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center shadow-md shadow-amber-950/50">
            <Swords className="w-4 h-4 text-slate-950 stroke-[2.5]" />
          </div>
          <div className="leading-tight">
            <h1 className="font-black text-sm tracking-tight text-white">VGC Lab</h1>
            <p className="text-[10px] text-slate-500 hidden sm:block">Reg M-C • 66 SP</p>
          </div>
        </div>

        {/* 3 Clean Primary Workspaces */}
        <nav className="flex items-center bg-white/[0.03] border border-white/[0.06] rounded-xl p-1 gap-0.5">
          <button
            onClick={() => setPrimaryTab('live')}
            className={`px-3 sm:px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
              primaryTab === 'live'
                ? 'bg-amber-400 text-slate-950 shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Turn 1 Leads</span>
          </button>

          <button
            onClick={() => setPrimaryTab('tracker')}
            className={`px-3 sm:px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
              primaryTab === 'tracker'
                ? 'bg-amber-400 text-slate-950 shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Gamepad2 className="w-3.5 h-3.5" />
            <span>Live Match</span>
          </button>

          <button
            onClick={() => setPrimaryTab('leads')}
            className={`px-3 sm:px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
              primaryTab === 'leads'
                ? 'bg-amber-400 text-slate-950 shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Target className="w-3.5 h-3.5" />
            <span>Lead Matchups</span>
          </button>

          <button
            onClick={() => setPrimaryTab('replay')}
            className={`px-3 sm:px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
              primaryTab === 'replay'
                ? 'bg-amber-400 text-slate-950 shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>Match Replay</span>
          </button>
        </nav>

        {/* Teams Upload CTA + Simple / Tech Mode Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openTeamModal('p1')}
            className="px-2.5 py-1.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-200 text-xs font-bold flex items-center gap-1.5 transition-all"
            title="Upload Pokepaste URL, .txt file, or pick from Meta Teams"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Teams</span>
          </button>

          <div className="flex items-center bg-white/[0.03] border border-white/[0.06] rounded-xl p-1 text-xs shrink-0">
            <button
              onClick={() => {
                setAppMode('battle');
                if (replayView === 'matrix') setReplayView('turn');
              }}
              className={`px-2.5 py-1 rounded-lg font-bold transition-all ${
                appMode === 'battle'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
              title="Clean Battle View: Focus on Pokémon, stats & clear recommendations"
            >
              Simple
            </button>
            <button
              onClick={() => setAppMode('tech')}
              className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 transition-all ${
                appMode === 'tech'
                  ? 'bg-indigo-500/25 text-indigo-300 border border-indigo-500/40'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
              title="Tech Mode: Unlock 8×8 payoff matrices, cell inspector & full EV math"
            >
              <Sliders className="w-3 h-3" />
              <span>Tech</span>
            </button>
          </div>
        </div>
      </header>

      <TeamUploadModal
        isOpen={teamModalOpen}
        initialSide={teamModalSide}
        onClose={() => setTeamModalOpen(false)}
        onTeamsUpdated={handleTeamsUpdated}
      />

      {/* Error Toast */}
      {error && (
        <div className="bg-rose-950/60 border-b border-rose-800/60 px-6 py-2 text-xs text-rose-200 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-rose-300 hover:text-white font-bold ml-4">
            Dismiss
          </button>
        </div>
      )}

      {/* Stale Lead Matchups / Replay Banner when user uploaded new Pokepastes */}
      {isLeadsStale && (primaryTab === 'leads' || primaryTab === 'replay') && (
        <div className="bg-amber-950/50 border-b border-amber-500/35 px-6 py-2.5 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-3">
          <span>
            <strong>New teams detected!</strong> Lead Matchups & Match Replays are still showing the previous simulated matchup.
          </span>
          <button
            type="button"
            onClick={handleSimulateLeads}
            disabled={simulatingLeads}
            className="px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs flex items-center gap-1.5 transition-all disabled:opacity-50"
          >
            {simulatingLeads ? (
              <>
                <div className="w-3 h-3 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                <span>Simulating 9 Matches (~15s)...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>Simulate for Current Teams</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6">
        {loading && !matchLog ? (
          <div className="py-24 text-center text-slate-400 text-sm">Loading team data...</div>
        ) : primaryTab === 'live' ? (
          /* WORKSPACE 1: TURN 1 LEAD ADVISOR */
          <LiveBattleAssistant
            leadsAnalysis={leadsAnalysis}
            teamsData={teamsData}
            teamsVersion={teamsVersion}
            onOpenTeamModal={openTeamModal}
            p1Name={matchLog?.p1TeamName || 'Player 1'}
            p2Name={matchLog?.p2TeamName || 'Player 2'}
            appMode={appMode}
          />
        ) : primaryTab === 'tracker' ? (
          /* WORKSPACE 2: TURN-BY-TURN INTERACTIVE LIVE MATCH TRACKER */
          <LiveMatchTracker
            leadsAnalysis={leadsAnalysis}
            teamsData={teamsData}
            teamsVersion={teamsVersion}
            onOpenTeamModal={openTeamModal}
            p1Name={matchLog?.p1TeamName || 'Player 1'}
            p2Name={matchLog?.p2TeamName || 'Player 2'}
            appMode={appMode}
          />
        ) : primaryTab === 'leads' && leadsAnalysis ? (
          /* WORKSPACE 2: TEAM PREVIEW & 3x3 LEAD MATCHUPS */
          <LeadMatrixView
            leadsAnalysis={leadsAnalysis}
            selectedMatchKey={selectedMatchKey}
            onSelectMatch={(key) => handleSelectLeadMatch(key, true)}
            onResimulate={handleSimulateLeads}
            simulatingLeads={simulatingLeads}
          />
        ) : matchLog ? (
          /* WORKSPACE 3: MATCH REPLAY (Self-contained toolbar + Story / Turn / Result) */
          <div className="flex flex-col gap-5">
            {/* Compact Unified Replay Control Bar */}
            <div className="bg-[#10131c] border border-white/[0.07] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              {/* Left: Match / Lead Pair Picker + Upload */}
              <div className="flex items-center gap-2 min-w-0">
                {leadsAnalysis ? (
                  <select
                    value={selectedMatchKey}
                    onChange={e => handleSelectLeadMatch(e.target.value, false)}
                    className="bg-[#090b10] border border-white/[0.08] text-xs text-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-amber-400/60 max-w-[260px] truncate"
                  >
                    {leadsAnalysis.p1TopLeads.map((l1, i) =>
                      leadsAnalysis.p2TopLeads.map((l2, j) => {
                        const key = `${i}_${j}`;
                        return (
                          <option key={key} value={key}>
                            {l1.leadNames.join('+')} vs {l2.leadNames.join('+')}
                          </option>
                        );
                      })
                    )}
                  </select>
                ) : (
                  <select
                    value={selectedLog}
                    onChange={e => {
                      setSelectedLog(e.target.value);
                      loadLogFile(e.target.value);
                    }}
                    className="bg-[#090b10] border border-white/[0.08] text-xs text-slate-200 rounded-lg px-2.5 py-1.5 font-mono"
                  >
                    {availableLogs.map(log => (
                      <option key={log} value={log}>
                        {log}
                      </option>
                    ))}
                  </select>
                )}

                <label
                  title="Upload custom match JSON"
                  className="cursor-pointer p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-slate-400 hover:text-white border border-white/[0.06] transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <input type="file" accept=".json" className="hidden" onChange={handleFileUpload} />
                </label>
              </div>

              {/* Center: Clean Turn Stepper */}
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handlePrev}
                  disabled={!isViewingOutcome && currentTurnIdx <= 0}
                  className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] disabled:opacity-30 text-slate-200 transition-colors"
                  title="Previous Turn"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <span className="px-2.5 py-1 rounded-lg bg-[#090b10] border border-white/[0.06] text-xs font-mono font-bold text-slate-200 min-w-[92px] text-center">
                  {isViewingOutcome ? '🏆 Final' : `Turn ${currentTurnIdx + 1} / ${totalTurns}`}
                </span>

                <button
                  onClick={handleNext}
                  disabled={isViewingOutcome}
                  className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] disabled:opacity-30 text-slate-200 transition-colors"
                  title="Next Turn"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                <button
                  onClick={() => {
                    if (isViewingOutcome) setIsViewingOutcome(false);
                    setIsPlaying(p => !p);
                  }}
                  className={`p-1.5 rounded-lg transition-colors ml-1 ${
                    isPlaying
                      ? 'bg-sky-500 text-slate-950'
                      : 'bg-white/[0.04] hover:bg-white/[0.09] text-slate-300'
                  }`}
                  title={isPlaying ? 'Pause' : 'Autoplay'}
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>

                <button
                  onClick={() => {
                    setIsViewingOutcome(v => !v);
                    setIsPlaying(false);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ml-1 ${
                    isViewingOutcome
                      ? 'bg-amber-400 text-slate-950 shadow-sm'
                      : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  <Trophy className="w-3.5 h-3.5" />
                  <span>Result</span>
                </button>
              </div>

              {/* Right: Clean Sub-View Switcher (hidden while on Final Result) */}
              {!isViewingOutcome && (
                <div className="flex items-center bg-[#090b10] border border-white/[0.06] rounded-xl p-0.5 text-xs">
                  <button
                    onClick={() => setReplayView('story')}
                    className={`px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1 transition-all ${
                      replayView === 'story'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <ScrollText className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Story</span>
                  </button>
                  <button
                    onClick={() => setReplayView('turn')}
                    className={`px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1 transition-all ${
                      replayView === 'turn'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                    <span>Turn Plays</span>
                  </button>
                  {appMode === 'tech' && (
                    <button
                      onClick={() => setReplayView('matrix')}
                      className={`px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1 transition-all ${
                        replayView === 'matrix'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5 text-indigo-400" />
                      <span>8×8 Matrix</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Replay Body */}
            {isViewingOutcome ? (
              <MatchOutcomeView
                matchLog={matchLog}
                teamsData={teamsData || undefined}
                onReplayFromStart={() => {
                  handleFirst();
                  setReplayView('story');
                }}
                onInspectLastTurn={() => {
                  handleLast();
                  setReplayView('turn');
                }}
                onJumpToTurn={(turnIdx) => {
                  setIsViewingOutcome(false);
                  setCurrentTurnIdx(turnIdx);
                  setReplayView('turn');
                }}
                onOpenLiveAssistant={() => {
                  setIsViewingOutcome(false);
                  setPrimaryTab('live');
                }}
              />
            ) : replayView === 'story' ? (
              <BattleTimelineView
                matchLog={matchLog}
                currentTurnIdx={currentTurnIdx}
                onJumpToTurn={(turnIdx) => {
                  setCurrentTurnIdx(turnIdx);
                  setReplayView('turn');
                }}
                onViewOutcome={() => setIsViewingOutcome(true)}
              />
            ) : currentTurn ? (
              <div className="flex flex-col gap-5">
                <div className="rounded-2xl overflow-hidden border border-white/[0.07]">
                  <BoardHeader
                    board={currentTurn.boardBefore}
                    p1Name={matchLog.p1TeamName}
                    p2Name={matchLog.p2TeamName}
                    turn={currentTurn.turn}
                    totalTurns={totalTurns}
                    gameValue={currentTurn.gameValue}
                    winner={matchLog.winner}
                  />
                </div>

                {replayView === 'matrix' && appMode === 'tech' ? (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                    <div className="lg:col-span-8 flex flex-col gap-5">
                      <PayoffHeatmap
                        p1Actions={currentTurn.p1Actions}
                        p2Actions={currentTurn.p2Actions}
                        payoffMatrix={currentTurn.payoffMatrix}
                        chosenP1Index={currentTurn.chosenP1Index}
                        chosenP2Index={currentTurn.chosenP2Index}
                        selectedCell={selectedCell}
                        onSelectCell={(i, j) => setSelectedCell({ i, j })}
                      />
                      <CellInspector
                        selectedCell={selectedCell}
                        p1Action={currentTurn.p1Actions[selectedCell.i]}
                        p2Action={currentTurn.p2Actions[selectedCell.j]}
                        summary={currentTurn.cellSummaries?.[selectedCell.i]?.[selectedCell.j]}
                        isPlayed={
                          selectedCell.i === currentTurn.chosenP1Index &&
                          selectedCell.j === currentTurn.chosenP2Index
                        }
                        p1Name={matchLog.p1TeamName}
                        p2Name={matchLog.p2TeamName}
                      />
                    </div>
                    <div className="lg:col-span-4">
                      <StrategySidebar
                        p1Actions={currentTurn.p1Actions}
                        p2Actions={currentTurn.p2Actions}
                        p1Name={matchLog.p1TeamName}
                        p2Name={matchLog.p2TeamName}
                        chosenP1Index={currentTurn.chosenP1Index}
                        chosenP2Index={currentTurn.chosenP2Index}
                        gameValue={currentTurn.gameValue}
                        grade={currentTurn.grade}
                        evLoss={currentTurn.evLoss}
                        bestCounterIndex={currentTurn.bestCounterIndex}
                        bestCounterLabel={currentTurn.bestCounterLabel}
                      />
                    </div>
                  </div>
                ) : (
                  <div className={appMode === 'tech' ? 'grid grid-cols-1 lg:grid-cols-12 gap-5' : ''}>
                    <div className={appMode === 'tech' ? 'lg:col-span-8' : ''}>
                      <TopRecommendations
                        turnLog={currentTurn}
                        p1Name={matchLog.p1TeamName}
                        p2Name={matchLog.p2TeamName}
                      />
                    </div>
                    {appMode === 'tech' && (
                      <div className="lg:col-span-4">
                        <StrategySidebar
                          p1Actions={currentTurn.p1Actions}
                          p2Actions={currentTurn.p2Actions}
                          p1Name={matchLog.p1TeamName}
                          p2Name={matchLog.p2TeamName}
                          chosenP1Index={currentTurn.chosenP1Index}
                          chosenP2Index={currentTurn.chosenP2Index}
                          gameValue={currentTurn.gameValue}
                          grade={currentTurn.grade}
                          evLoss={currentTurn.evLoss}
                          bestCounterIndex={currentTurn.bestCounterIndex}
                          bestCounterLabel={currentTurn.bestCounterLabel}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </main>
    </div>
  );
}

export default App;
