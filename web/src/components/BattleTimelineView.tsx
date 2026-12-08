import React, { useState } from 'react';
import { MatchLog, TurnLog } from '../types';
import { PokemonSprite } from './PokemonSprite';
import {
  ScrollText,
  Swords,
  Skull,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Trophy,
  Sparkles,
  CloudRain,
  Wind,
  Calculator
} from 'lucide-react';

interface BattleTimelineViewProps {
  matchLog: MatchLog;
  currentTurnIdx?: number;
  onJumpToTurn?: (turnIdx: number) => void;
  onViewOutcome?: () => void;
  embedded?: boolean;
}

export const BattleTimelineView: React.FC<BattleTimelineViewProps> = ({
  matchLog,
  currentTurnIdx,
  onJumpToTurn,
  onViewOutcome,
  embedded = false
}) => {
  const [expandedCalcs, setExpandedCalcs] = useState<Record<number, boolean>>({});
  const turns = matchLog.turns || [];

  const toggleCalcs = (turnNum: number) => {
    setExpandedCalcs(prev => ({ ...prev, [turnNum]: !prev[turnNum] }));
  };

  return (
    <div className={`flex flex-col gap-4 ${embedded ? '' : 'max-w-5xl mx-auto'}`}>
      {/* Section Header */}
      <div className="bg-[#0e1015] border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <ScrollText className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-white tracking-tight flex items-center gap-2">
              <span>Turn-by-Turn Battle Story</span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                {turns.length} Turns
              </span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              See what happened each turn — moves chosen, knockouts, damage calcs, and momentum swings.
            </p>
          </div>
        </div>

        {!embedded && onViewOutcome && (
          <button
            onClick={onViewOutcome}
            className="px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 text-xs font-bold flex items-center gap-1.5 transition-all shrink-0"
          >
            <Trophy className="w-3.5 h-3.5 text-amber-400" />
            <span>Jump to Final Result</span>
          </button>
        )}
      </div>

      {/* Vertical Timeline */}
      <div className="relative flex flex-col gap-4">
        {/* Connecting vertical line */}
        <div className="hidden sm:block absolute left-6 top-6 bottom-6 w-0.5 bg-gradient-to-b from-cyan-500/50 via-slate-700/60 to-amber-500/50 pointer-events-none" />

        {turns.map((t: TurnLog, idx: number) => {
          const isCurrent = currentTurnIdx === idx;
          const isFinal = idx === turns.length - 1;
          const p1Act = t.p1Actions[t.chosenP1Index];
          const p2Act = t.p2Actions[t.chosenP2Index];
          const cell = t.cellSummaries?.[t.chosenP1Index]?.[t.chosenP2Index];

          const prevVal = idx > 0 ? turns[idx - 1].gameValue : 0;
          const delta = t.gameValue - prevVal;
          const p1KOs = cell?.p1KOs || [];
          const p2KOs = cell?.p2KOs || [];
          const calcDescs = cell?.calcDescs || [];
          const showCalcs = expandedCalcs[t.turn] ?? (p1KOs.length > 0 || p2KOs.length > 0 || isFinal);

          return (
            <div key={t.turn} className="relative sm:pl-14">
              {/* Timeline Node Dot */}
              <div
                className={`hidden sm:flex absolute left-3 top-5 w-6 h-6 rounded-full items-center justify-center text-[10px] font-black border-2 z-10 ${
                  isFinal
                    ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-lg shadow-amber-500/30'
                    : isCurrent
                    ? 'bg-cyan-400 text-slate-950 border-cyan-200'
                    : 'bg-slate-900 text-slate-300 border-slate-600'
                }`}
              >
                {t.turn}
              </div>

              {/* Turn Card */}
              <div
                className={`bg-[#0e1015] border rounded-2xl p-4 shadow-lg transition-all flex flex-col gap-3 ${
                  isFinal
                    ? 'border-amber-500/50 ring-1 ring-amber-500/20'
                    : isCurrent
                    ? 'border-cyan-500/60 ring-1 ring-cyan-500/20'
                    : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                {/* Turn Header Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-lg bg-slate-800 text-white font-black text-xs uppercase tracking-wider">
                      Turn {t.turn}
                    </span>

                    {isFinal && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold uppercase flex items-center gap-1">
                        <Sparkles className="w-3 h-3 text-amber-400" />
                        Decisive Final Turn
                      </span>
                    )}

                    {/* Active Field Conditions */}
                    {t.boardBefore.weather && (
                      <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px] font-semibold flex items-center gap-1">
                        <CloudRain className="w-3 h-3" />
                        {t.boardBefore.weather}
                      </span>
                    )}
                    {t.boardBefore.terrain && (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                        {t.boardBefore.terrain}
                      </span>
                    )}
                    {(t.boardBefore.p1SideConditions.length > 0 || t.boardBefore.p2SideConditions.length > 0) && (
                      <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-semibold flex items-center gap-1">
                        <Wind className="w-3 h-3" />
                        {[...t.boardBefore.p1SideConditions, ...t.boardBefore.p2SideConditions].join(', ')}
                      </span>
                    )}
                  </div>

                  {/* Advantage & Inspect Button */}
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded border ${
                        t.gameValue > 0.05
                          ? 'bg-cyan-950/50 text-cyan-300 border-cyan-500/30'
                          : t.gameValue < -0.05
                          ? 'bg-rose-950/50 text-rose-300 border-rose-500/30'
                          : 'bg-slate-900 text-slate-300 border-slate-700'
                      }`}
                    >
                      {t.gameValue > 0 ? `P1 +${t.gameValue.toFixed(2)}` : t.gameValue < 0 ? `P2 ${t.gameValue.toFixed(2)}` : 'Even 0.00'}
                      {idx > 0 && Math.abs(delta) >= 0.05 && (
                        <span className={`ml-1 text-[10px] ${delta > 0 ? 'text-cyan-400' : 'text-rose-400'}`}>
                          ({delta > 0 ? '▲' : '▼'}{Math.abs(delta).toFixed(2)})
                        </span>
                      )}
                    </span>

                    {onJumpToTurn && (
                      <button
                        onClick={() => onJumpToTurn(idx)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold flex items-center gap-1 transition-all border border-slate-700/70"
                      >
                        <span>Inspect</span>
                        <ChevronRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Active Field Snapshot (Before Moves) */}
                <div className="grid grid-cols-1 md:grid-cols-11 gap-2 items-center bg-slate-950/70 border border-slate-800/80 rounded-xl p-2.5">
                  {/* P1 Active */}
                  <div className="md:col-span-5 flex items-center gap-2 flex-wrap">
                    {t.boardBefore.p1Active.map((mon, mIdx) => (
                      <div
                        key={mIdx}
                        className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border flex-1 min-w-[120px] ${
                          mon.hpPct === 0
                            ? 'bg-slate-950 border-slate-800 opacity-50'
                            : 'bg-slate-900 border-cyan-500/30'
                        }`}
                      >
                        <PokemonSprite name={mon.species || mon.name} isMega={mon.isMega} className="w-7 h-7 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-slate-100 truncate">{mon.name}</span>
                            <span className={`font-mono text-[10px] ${mon.hpPct === 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                              {mon.hpPct}%
                            </span>
                          </div>
                          <div className="w-full h-1 bg-slate-800 rounded-full mt-0.5 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                mon.hpPct > 50 ? 'bg-emerald-500' : mon.hpPct > 20 ? 'bg-amber-400' : 'bg-rose-500'
                              }`}
                              style={{ width: `${mon.hpPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* VS divider */}
                  <div className="md:col-span-1 flex items-center justify-center">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">VS</span>
                  </div>

                  {/* P2 Active */}
                  <div className="md:col-span-5 flex items-center gap-2 flex-wrap">
                    {t.boardBefore.p2Active.map((mon, mIdx) => (
                      <div
                        key={mIdx}
                        className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border flex-1 min-w-[120px] ${
                          mon.hpPct === 0
                            ? 'bg-slate-950 border-slate-800 opacity-50'
                            : 'bg-slate-900 border-rose-500/30'
                        }`}
                      >
                        <PokemonSprite name={mon.species || mon.name} isMega={mon.isMega} className="w-7 h-7 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-slate-100 truncate">{mon.name}</span>
                            <span className={`font-mono text-[10px] ${mon.hpPct === 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                              {mon.hpPct}%
                            </span>
                          </div>
                          <div className="w-full h-1 bg-slate-800 rounded-full mt-0.5 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                mon.hpPct > 50 ? 'bg-emerald-500' : mon.hpPct > 20 ? 'bg-amber-400' : 'bg-rose-500'
                              }`}
                              style={{ width: `${mon.hpPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Moves Played Side-by-Side */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {/* P1 Move */}
                  <div className="p-2.5 rounded-xl bg-cyan-950/20 border border-cyan-500/30 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-400 mb-0.5">
                        {matchLog.p1TeamName} (P1) Played
                      </div>
                      <div className="text-xs sm:text-sm font-bold text-white">
                        {p1Act?.label || 'Unknown Action'}
                      </div>
                    </div>
                    {p1Act && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shrink-0">
                        {(p1Act.prob * 100).toFixed(0)}%
                      </span>
                    )}
                  </div>

                  {/* P2 Move */}
                  <div className="p-2.5 rounded-xl bg-rose-950/20 border border-rose-500/30 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-rose-400 mb-0.5">
                        {matchLog.p2TeamName} (P2) Played
                      </div>
                      <div className="text-xs sm:text-sm font-bold text-white">
                        {p2Act?.label || 'Unknown Action'}
                      </div>
                    </div>
                    {p2Act && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 shrink-0">
                        {(p2Act.prob * 100).toFixed(0)}%
                      </span>
                    )}
                  </div>
                </div>

                {/* Outcomes: Knockouts & Field Notes */}
                {(p1KOs.length > 0 || p2KOs.length > 0 || cell?.notes) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {p1KOs.map((ko, kIdx) => (
                      <span
                        key={`p1ko-${kIdx}`}
                        className="px-2.5 py-1 rounded-lg bg-rose-950/70 text-rose-200 border border-rose-500/50 text-xs font-bold flex items-center gap-1.5"
                      >
                        <Skull className="w-3.5 h-3.5 text-rose-400" />
                        <span>P1 {ko} Fainted!</span>
                      </span>
                    ))}
                    {p2KOs.map((ko, kIdx) => (
                      <span
                        key={`p2ko-${kIdx}`}
                        className="px-2.5 py-1 rounded-lg bg-cyan-950/70 text-cyan-200 border border-cyan-500/50 text-xs font-bold flex items-center gap-1.5"
                      >
                        <Skull className="w-3.5 h-3.5 text-cyan-400" />
                        <span>P2 {ko} Fainted!</span>
                      </span>
                    ))}
                    {cell?.notes && (
                      <span className="px-2.5 py-1 rounded-lg bg-indigo-950/60 text-indigo-200 border border-indigo-500/40 text-xs font-medium flex items-center gap-1.5">
                        <Swords className="w-3.5 h-3.5 text-indigo-400" />
                        <span>{cell.notes}</span>
                      </span>
                    )}
                  </div>
                )}

                {/* Collapsible Damage Calculations */}
                {calcDescs.length > 0 && (
                  <div className="border-t border-slate-800/80 pt-2">
                    <button
                      type="button"
                      onClick={() => toggleCalcs(t.turn)}
                      className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 hover:text-amber-300 transition-colors"
                    >
                      <Calculator className="w-3.5 h-3.5 text-amber-400" />
                      <span>
                        {showCalcs ? 'Hide Damage Calcs' : `Show Damage Calcs (${calcDescs.length})`}
                      </span>
                      {showCalcs ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>

                    {showCalcs && (
                      <div className="mt-2 flex flex-col gap-1 bg-slate-950/80 border border-slate-800/80 rounded-lg p-2.5">
                        {calcDescs.map((desc, dIdx) => (
                          <div key={dIdx} className="text-[11px] font-mono text-slate-300 leading-relaxed">
                            • {desc}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {/* Final Knockout Node at End of Timeline */}
        {!embedded && (
          <div className="relative sm:pl-14">
            <div className="hidden sm:flex absolute left-3 top-4 w-6 h-6 rounded-full bg-amber-400 text-slate-950 border-2 border-amber-200 items-center justify-center z-10 shadow-lg">
              <Trophy className="w-3 h-3" />
            </div>
            <div className="bg-gradient-to-r from-amber-950/30 via-[#0e1015] to-[#0e1015] border border-amber-500/40 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Trophy className="w-5 h-5 text-amber-400 shrink-0" />
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
                    Match Complete after Turn {matchLog.totalTurns}
                  </div>
                  <div className="text-sm font-black text-white">
                    {matchLog.winner === 'p1'
                      ? `${matchLog.p1TeamName} (P1) Wins by Knockout!`
                      : matchLog.winner === 'p2'
                      ? `${matchLog.p2TeamName} (P2) Wins by Knockout!`
                      : 'Match Ended in a Tie'}
                  </div>
                </div>
              </div>
              {onViewOutcome && (
                <button
                  onClick={onViewOutcome}
                  className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs uppercase tracking-wider transition-all"
                >
                  View Final Roster & Result
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
