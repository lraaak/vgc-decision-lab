import React from 'react';
import { FullLeadsAnalysis } from '../types';
import { PokemonSprite } from './PokemonSprite';
import { Sparkles, Swords, Target } from 'lucide-react';

interface LeadMatrixViewProps {
  leadsAnalysis: FullLeadsAnalysis;
  selectedMatchKey: string;
  onSelectMatch: (matchKey: string) => void;
  onResimulate?: () => void;
  simulatingLeads?: boolean;
}

export const LeadMatrixView: React.FC<LeadMatrixViewProps> = ({
  leadsAnalysis,
  selectedMatchKey,
  onSelectMatch,
  onResimulate,
  simulatingLeads = false
}) => {
  const { p1TopLeads, p2TopLeads, matchupMatrix } = leadsAnalysis;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-slate-800/90 border border-slate-700/80 rounded-xl p-5 shadow-lg backdrop-blur-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="p-1.5 bg-indigo-500/20 text-indigo-400 rounded-lg">
                <Target className="w-5 h-5" />
              </span>
              <h2 className="text-xl font-bold text-white tracking-wide">
                Team Preview & Major Lead Combinations
              </h2>
            </div>
            <p className="text-sm text-slate-400">
              Evaluated using Mixed-Strategy Nash Equilibrium at Turn 0. Select any lead pairing to inspect its simulated full match.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300 bg-slate-900/60 px-3 py-2 rounded-lg border border-slate-700">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>9 Matchup Simulations Generated</span>
            </div>
            {onResimulate && (
              <button
                type="button"
                onClick={onResimulate}
                disabled={simulatingLeads}
                className="px-3 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs flex items-center gap-1.5 transition-all disabled:opacity-50"
              >
                {simulatingLeads ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                    <span>Simulating 9 Matches...</span>
                  </>
                ) : (
                  <>
                    <Swords className="w-3.5 h-3.5" />
                    <span>Re-Simulate Current Teams</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Top 3 Leads Comparison Cards (P1 & P2 side-by-side) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Player 1 Top 3 Leads */}
        <div className="space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-blue-500/30">
            <div className="w-3 h-3 rounded-full bg-blue-500 shadow-sm shadow-blue-500/50" />
            <h3 className="text-base font-bold text-blue-400 tracking-wide uppercase">
              Player 1 Top 3 Leads
            </h3>
          </div>

          <div className="space-y-3">
            {p1TopLeads.map((lead, idx) => {
              const isSelected = selectedMatchKey.startsWith(`${idx}_`);
              const probPct = Math.round((lead.prob || 0) * 100);

              return (
                <div
                  key={idx}
                  className={`relative p-4 rounded-xl border transition-all duration-200 ${
                    isSelected
                      ? 'bg-blue-950/40 border-blue-500 shadow-md shadow-blue-900/20'
                      : 'bg-slate-800/60 border-slate-700/70 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold px-2 py-0.5 rounded bg-blue-900/60 text-blue-300 border border-blue-700/50">
                        #{idx + 1} Lead
                      </span>
                      <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-700/60 text-slate-200">
                        {lead.archetype}
                      </span>
                    </div>
                    {lead.prob !== undefined && (
                      <span className="text-xs font-bold text-amber-400 bg-amber-950/40 border border-amber-800/40 px-2 py-0.5 rounded">
                        {probPct}% Nash Weight
                      </span>
                    )}
                  </div>

                  {/* Sprites & Names */}
                  <div className="flex items-center gap-4 py-2">
                    <div className="flex items-center gap-2 bg-slate-900/60 p-2 rounded-lg border border-slate-700/60">
                      <div className="flex items-center -space-x-2">
                        <PokemonSprite name={lead.leadNames[0]} className="w-9 h-9" />
                        <PokemonSprite name={lead.leadNames[1]} className="w-9 h-9" />
                      </div>
                      <div className="text-xs">
                        <p className="font-bold text-white">
                          {lead.leadNames[0]} + {lead.leadNames[1]}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Back: {lead.backNames.join(', ')}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Strategic Explanation */}
                  <p className="text-xs text-slate-300 leading-relaxed bg-slate-900/30 p-2.5 rounded-lg border border-slate-800/80">
                    💡 <strong className="text-slate-200">Why this lead:</strong> {lead.explanation}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Player 2 Top 3 Leads */}
        <div className="space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-rose-500/30">
            <div className="w-3 h-3 rounded-full bg-rose-500 shadow-sm shadow-rose-500/50" />
            <h3 className="text-base font-bold text-rose-400 tracking-wide uppercase">
              Player 2 Top 3 Leads
            </h3>
          </div>

          <div className="space-y-3">
            {p2TopLeads.map((lead, idx) => {
              const isSelected = selectedMatchKey.endsWith(`_${idx}`);
              const probPct = Math.round((lead.prob || 0) * 100);

              return (
                <div
                  key={idx}
                  className={`relative p-4 rounded-xl border transition-all duration-200 ${
                    isSelected
                      ? 'bg-rose-950/40 border-rose-500 shadow-md shadow-rose-900/20'
                      : 'bg-slate-800/60 border-slate-700/70 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold px-2 py-0.5 rounded bg-rose-900/60 text-rose-300 border border-rose-700/50">
                        #{idx + 1} Lead
                      </span>
                      <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-700/60 text-slate-200">
                        {lead.archetype}
                      </span>
                    </div>
                    {lead.prob !== undefined && (
                      <span className="text-xs font-bold text-amber-400 bg-amber-950/40 border border-amber-800/40 px-2 py-0.5 rounded">
                        {probPct}% Nash Weight
                      </span>
                    )}
                  </div>

                  {/* Sprites & Names */}
                  <div className="flex items-center gap-4 py-2">
                    <div className="flex items-center gap-2 bg-slate-900/60 p-2 rounded-lg border border-slate-700/60">
                      <div className="flex items-center -space-x-2">
                        <PokemonSprite name={lead.leadNames[0]} className="w-9 h-9" />
                        <PokemonSprite name={lead.leadNames[1]} className="w-9 h-9" />
                      </div>
                      <div className="text-xs">
                        <p className="font-bold text-white">
                          {lead.leadNames[0]} + {lead.leadNames[1]}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Back: {lead.backNames.join(', ')}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Strategic Explanation */}
                  <p className="text-xs text-slate-300 leading-relaxed bg-slate-900/30 p-2.5 rounded-lg border border-slate-800/80">
                    💡 <strong className="text-slate-200">Why this lead:</strong> {lead.explanation}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 3x3 Lead Matchup Matrix Grid */}
      <div className="bg-slate-800/90 border border-slate-700/80 rounded-xl p-5 shadow-lg">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Swords className="w-4 h-4 text-indigo-400" />
              Lead Matchup Matrix (3×3 Simulations)
            </h3>
            <p className="text-xs text-slate-400">
              Click any matchup cell below to load and inspect its full turn-by-turn simulation.
            </p>
          </div>
          <span className="text-xs text-slate-400">
            Active: <strong className="text-indigo-300">P1 #{Number(selectedMatchKey.split('_')[0]) + 1} vs P2 #{Number(selectedMatchKey.split('_')[1]) + 1}</strong>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="p-2 text-left text-xs font-semibold text-slate-400 bg-slate-900/60 rounded-tl-lg">
                  P1 Leads \ P2 Leads
                </th>
                {p2TopLeads.map((l2, j) => (
                  <th key={j} className="p-2 text-center text-xs font-bold text-rose-300 bg-slate-900/60 border-l border-slate-700/60">
                    <div className="flex flex-col items-center gap-1">
                      <span className="text-[11px] text-slate-400 font-normal">P2 Lead #{j + 1}</span>
                      <div className="flex items-center -space-x-1">
                        <PokemonSprite name={l2.leadNames[0]} className="w-7 h-7" />
                        <PokemonSprite name={l2.leadNames[1]} className="w-7 h-7" />
                      </div>
                      <span className="text-xs truncate max-w-[140px]">{l2.leadNames.join(' + ')}</span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matchupMatrix.map((row, i) => {
                const l1 = p1TopLeads[i];

                return (
                  <tr key={i} className="border-t border-slate-700/60">
                    {/* Row header: P1 lead */}
                    <td className="p-3 bg-slate-900/40 text-blue-300 font-medium text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-400 font-normal">#{i + 1}</span>
                        <div className="flex items-center -space-x-1">
                          <PokemonSprite name={l1.leadNames[0]} className="w-7 h-7" />
                          <PokemonSprite name={l1.leadNames[1]} className="w-7 h-7" />
                        </div>
                        <span className="font-bold truncate max-w-[140px]">{l1.leadNames.join(' + ')}</span>
                      </div>
                    </td>

                    {/* 3 Columns: Matchup cells */}
                    {row.map((cell, j) => {
                      const matchKey = `${i}_${j}`;
                      const isSelected = selectedMatchKey === matchKey;
                      const val = cell.turn1GameValue;
                      const isP1Adv = val > 0.02;
                      const isP2Adv = val < -0.02;

                      return (
                        <td
                          key={j}
                          onClick={() => onSelectMatch(matchKey)}
                          className={`p-3 border-l border-slate-700/60 text-center cursor-pointer transition-all ${
                            isSelected
                              ? 'bg-indigo-950/70 ring-2 ring-indigo-500'
                              : 'bg-slate-900/20 hover:bg-slate-700/40'
                          }`}
                        >
                          <div className="flex flex-col items-center gap-1">
                            {/* Turn 1 Value Badge */}
                            <span
                              className={`text-xs font-bold px-2 py-0.5 rounded ${
                                isP1Adv
                                  ? 'bg-blue-900/60 text-blue-300 border border-blue-700/40'
                                  : isP2Adv
                                  ? 'bg-rose-900/60 text-rose-300 border border-rose-700/40'
                                  : 'bg-slate-800 text-slate-300 border border-slate-700'
                              }`}
                            >
                              T1: {val > 0 ? `+${val}` : val}
                            </span>

                            {/* Winner & Turns */}
                            <div className="flex items-center gap-1.5 text-[11px]">
                              <span
                                className={`font-bold ${
                                  cell.winner === 'p1'
                                    ? 'text-blue-400'
                                    : cell.winner === 'p2'
                                    ? 'text-rose-400'
                                    : 'text-slate-400'
                                }`}
                              >
                                {cell.winner === 'p1' ? '👑 P1 Win' : cell.winner === 'p2' ? '👑 P2 Win' : 'Tie'}
                              </span>
                              <span className="text-slate-500">({cell.totalTurns}t)</span>
                            </div>

                            {/* Active pill */}
                            {isSelected ? (
                              <span className="text-[10px] font-bold text-indigo-300 bg-indigo-900/50 px-2 py-0.5 rounded-full mt-0.5">
                                ✓ Loaded in UI
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400 hover:text-white transition-colors mt-0.5">
                                Click to Inspect
                              </span>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
