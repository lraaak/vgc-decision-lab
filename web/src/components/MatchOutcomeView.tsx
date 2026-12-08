import React from 'react';
import { MatchLog, TeamsData } from '../types';
import { getOrDeriveFinalSummary } from '../utils/finalSummary';
import { PokemonSprite } from './PokemonSprite';
import { BattleTimelineView } from './BattleTimelineView';
import { getTypeColor } from '../utils/typeColors';
import { Trophy, Skull, Shield, Swords, RotateCcw, ChevronLeft, Zap, Sparkles } from 'lucide-react';

interface MatchOutcomeViewProps {
  matchLog: MatchLog;
  teamsData?: TeamsData;
  onReplayFromStart: () => void;
  onInspectLastTurn: () => void;
  onJumpToTurn?: (turnIdx: number) => void;
  onOpenLiveAssistant?: () => void;
}

export const MatchOutcomeView: React.FC<MatchOutcomeViewProps> = ({
  matchLog,
  teamsData,
  onReplayFromStart,
  onInspectLastTurn,
  onJumpToTurn,
  onOpenLiveAssistant
}) => {
  const summary = getOrDeriveFinalSummary(matchLog, teamsData);
  const isP1Winner = summary.winner === 'p1';
  const isP2Winner = summary.winner === 'p2';

  return (
    <div className="max-w-6xl mx-auto flex flex-col gap-6 py-6 px-4">
      {/* Grand Victory Header */}
      <div className="relative bg-gradient-to-b from-[#11131c] to-[#0a0c10] border border-slate-800 rounded-3xl p-6 md:p-8 shadow-2xl overflow-hidden text-center">
        {/* Ambient Top Glow */}
        <div
          className="absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-48 rounded-full blur-3xl opacity-30 pointer-events-none"
          style={{
            backgroundColor: isP1Winner ? '#06b6d4' : isP2Winner ? '#f43f5e' : '#eab308'
          }}
        />

        <div className="relative z-10 flex flex-col items-center gap-3">
          {/* Trophy Badge */}
          <div className="w-16 h-16 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center shadow-lg shadow-amber-500/10 mb-1">
            <Trophy className="w-8 h-8 text-amber-400" />
          </div>

          <div className="flex items-center gap-2">
            <span className="px-3 py-1 rounded-full bg-slate-800 text-slate-300 font-bold text-xs uppercase tracking-wider border border-slate-700">
              Match Complete • Turn {matchLog.totalTurns} of {matchLog.totalTurns}
            </span>
            <span className="px-3 py-1 rounded-full bg-amber-400/20 text-amber-300 font-bold text-xs uppercase tracking-wider border border-amber-400/30 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              Decided by Knockout
            </span>
          </div>

          <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-white tracking-tight">
            {summary.winner === 'tie' ? (
              'Match Ended in a Tie'
            ) : (
              <>
                <span className={isP1Winner ? 'text-cyan-400' : 'text-rose-400'}>
                  {summary.winnerName}
                </span>{' '}
                Wins!
              </>
            )}
          </h1>

          {/* Explicit Knockout Explanation */}
          <div className="max-w-2xl bg-slate-950/80 border border-slate-800/80 rounded-xl p-3.5 mt-2 text-xs sm:text-sm text-slate-300 leading-relaxed font-medium">
            <p>{summary.reason}</p>
          </div>
        </div>
      </div>

      {/* Side-by-Side Final Roster Status (4 vs 4) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Player 1 Final Team */}
        <div
          className={`bg-[#0d0f15] border rounded-2xl p-5 shadow-xl flex flex-col gap-4 ${
            isP1Winner
              ? 'border-cyan-500/60 shadow-cyan-950/20 ring-1 ring-cyan-500/30'
              : 'border-slate-800/80 opacity-90'
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <div className="flex items-center gap-2.5">
              <Shield className={`w-5 h-5 ${isP1Winner ? 'text-cyan-400' : 'text-slate-500'}`} />
              <div>
                <h3 className="font-black text-white text-base tracking-wide flex items-center gap-2">
                  <span>{matchLog.p1TeamName} (P1)</span>
                  {isP1Winner && (
                    <span className="px-2 py-0.5 rounded bg-cyan-400 text-slate-950 text-[10px] font-black uppercase">
                      👑 Victorious
                    </span>
                  )}
                  {!isP1Winner && summary.winner !== 'tie' && (
                    <span className="px-2 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-800 text-[10px] font-bold uppercase">
                      💀 Defeated
                    </span>
                  )}
                </h3>
              </div>
            </div>

            <div className="text-right">
              <span
                className={`text-xs font-mono font-bold ${
                  summary.p1Remaining === 0 ? 'text-rose-400' : 'text-cyan-300'
                }`}
              >
                {summary.p1Remaining} / 4 Remaining
              </span>
              {summary.p1Remaining === 0 && (
                <div className="text-[10px] text-rose-400/80 font-bold uppercase">All Fainted</div>
              )}
            </div>
          </div>

          {/* 4 Brought Pokémon Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {summary.p1FinalTeam.map((mon, idx) => {
              const typeColor = getTypeColor(mon.types?.[0]);

              return (
                <div
                  key={idx}
                  className={`p-3 rounded-xl border flex items-center gap-3 transition-all ${
                    mon.fainted
                      ? 'bg-slate-950/70 border-slate-800/60 opacity-60 grayscale-[40%]'
                      : 'bg-slate-900/90 border-slate-700/80 shadow-md'
                  }`}
                  style={{
                    borderTopColor: mon.fainted ? '#475569' : typeColor.hex
                  }}
                >
                  {/* Sprite */}
                  <div className="relative shrink-0">
                    <PokemonSprite
                      name={mon.species || mon.name}
                      isMega={(mon.species || mon.name).includes('Mega')}
                      className="w-12 h-12"
                    />
                    {mon.fainted && (
                      <div className="absolute inset-0 bg-slate-950/60 rounded flex items-center justify-center">
                        <Skull className="w-5 h-5 text-rose-500" />
                      </div>
                    )}
                  </div>

                  {/* Info & Health */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold text-xs text-white truncate">{mon.name}</span>
                      {mon.fainted ? (
                        <span className="text-[10px] font-black uppercase text-rose-400 bg-rose-950/80 px-1.5 py-0.2 rounded border border-rose-900/60">
                          Fainted
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-emerald-400 bg-emerald-950/80 px-1.5 py-0.2 rounded border border-emerald-900/60">
                          {mon.hpPct}% HP
                        </span>
                      )}
                    </div>

                    {/* Types */}
                    <div className="flex items-center gap-1 mt-1">
                      {mon.types?.map((t, tIdx) => {
                        const tc = getTypeColor(t);
                        return (
                          <span
                            key={tIdx}
                            className={`text-[8px] px-1 rounded uppercase font-bold ${tc.bg} ${tc.text}`}
                          >
                            {t}
                          </span>
                        );
                      })}
                    </div>

                    {/* HP Bar */}
                    <div className="w-full h-1.5 bg-slate-950 rounded-full mt-2 overflow-hidden border border-slate-800">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          mon.fainted ? 'w-0' : mon.hpPct > 50 ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                        style={{ width: `${mon.hpPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Player 2 Final Team */}
        <div
          className={`bg-[#0d0f15] border rounded-2xl p-5 shadow-xl flex flex-col gap-4 ${
            isP2Winner
              ? 'border-rose-500/60 shadow-rose-950/20 ring-1 ring-rose-500/30'
              : 'border-slate-800/80 opacity-90'
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <div className="flex items-center gap-2.5">
              <Swords className={`w-5 h-5 ${isP2Winner ? 'text-rose-400' : 'text-slate-500'}`} />
              <div>
                <h3 className="font-black text-white text-base tracking-wide flex items-center gap-2">
                  <span>{matchLog.p2TeamName} (P2)</span>
                  {isP2Winner && (
                    <span className="px-2 py-0.5 rounded bg-rose-500 text-white text-[10px] font-black uppercase">
                      👑 Victorious
                    </span>
                  )}
                  {!isP2Winner && summary.winner !== 'tie' && (
                    <span className="px-2 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-800 text-[10px] font-bold uppercase">
                      💀 Defeated
                    </span>
                  )}
                </h3>
              </div>
            </div>

            <div className="text-right">
              <span
                className={`text-xs font-mono font-bold ${
                  summary.p2Remaining === 0 ? 'text-rose-400' : 'text-rose-300'
                }`}
              >
                {summary.p2Remaining} / 4 Remaining
              </span>
              {summary.p2Remaining === 0 && (
                <div className="text-[10px] text-rose-400/80 font-bold uppercase">All Fainted</div>
              )}
            </div>
          </div>

          {/* 4 Brought Pokémon Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {summary.p2FinalTeam.map((mon, idx) => {
              const typeColor = getTypeColor(mon.types?.[0]);

              return (
                <div
                  key={idx}
                  className={`p-3 rounded-xl border flex items-center gap-3 transition-all ${
                    mon.fainted
                      ? 'bg-slate-950/70 border-slate-800/60 opacity-60 grayscale-[40%]'
                      : 'bg-slate-900/90 border-slate-700/80 shadow-md'
                  }`}
                  style={{
                    borderTopColor: mon.fainted ? '#475569' : typeColor.hex
                  }}
                >
                  {/* Sprite */}
                  <div className="relative shrink-0">
                    <PokemonSprite
                      name={mon.species || mon.name}
                      isMega={(mon.species || mon.name).includes('Mega')}
                      className="w-12 h-12"
                    />
                    {mon.fainted && (
                      <div className="absolute inset-0 bg-slate-950/60 rounded flex items-center justify-center">
                        <Skull className="w-5 h-5 text-rose-500" />
                      </div>
                    )}
                  </div>

                  {/* Info & Health */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold text-xs text-white truncate">{mon.name}</span>
                      {mon.fainted ? (
                        <span className="text-[10px] font-black uppercase text-rose-400 bg-rose-950/80 px-1.5 py-0.2 rounded border border-rose-900/60">
                          Fainted
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-emerald-400 bg-emerald-950/80 px-1.5 py-0.2 rounded border border-emerald-900/60">
                          {mon.hpPct}% HP
                        </span>
                      )}
                    </div>

                    {/* Types */}
                    <div className="flex items-center gap-1 mt-1">
                      {mon.types?.map((t, tIdx) => {
                        const tc = getTypeColor(t);
                        return (
                          <span
                            key={tIdx}
                            className={`text-[8px] px-1 rounded uppercase font-bold ${tc.bg} ${tc.text}`}
                          >
                            {t}
                          </span>
                        );
                      })}
                    </div>

                    {/* HP Bar */}
                    <div className="w-full h-1.5 bg-slate-950 rounded-full mt-2 overflow-hidden border border-slate-800">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          mon.fainted ? 'w-0' : mon.hpPct > 50 ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                        style={{ width: `${mon.hpPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Turn-by-Turn Match Recap right below Final Roster */}
      <div className="pt-2">
        <BattleTimelineView
          matchLog={matchLog}
          onJumpToTurn={onJumpToTurn}
          embedded={true}
        />
      </div>

      {/* Navigation & Action Footer */}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <button
          onClick={onReplayFromStart}
          className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs uppercase tracking-wider flex items-center gap-2 border border-slate-700 shadow-sm transition-all"
        >
          <RotateCcw className="w-4 h-4" />
          <span>Replay from Turn 1</span>
        </button>

        <button
          onClick={onInspectLastTurn}
          className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-xs uppercase tracking-wider flex items-center gap-2 border border-slate-700 shadow-sm transition-all"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>Inspect Turn {matchLog.totalTurns} (Decisive Play)</span>
        </button>

        {onOpenLiveAssistant && (
          <button
            onClick={onOpenLiveAssistant}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center gap-2 shadow-lg shadow-amber-950 transition-all"
          >
            <Zap className="w-4 h-4 fill-current" />
            <span>Open Live Matchup Assistant</span>
          </button>
        )}
      </div>
    </div>
  );
};
