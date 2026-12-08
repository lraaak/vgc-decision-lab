import React from 'react';
import { CellSummary, NashStrategyAction } from '../types';
import { Skull, AlertCircle, Info, Sparkles, Swords } from 'lucide-react';

interface CellInspectorProps {
  selectedCell: { i: number; j: number };
  p1Action?: NashStrategyAction;
  p2Action?: NashStrategyAction;
  summary?: CellSummary;
  isPlayed: boolean;
  p1Name: string;
  p2Name: string;
}

export const CellInspector: React.FC<CellInspectorProps> = ({
  selectedCell,
  p1Action,
  p2Action,
  summary,
  isPlayed,
  p1Name,
  p2Name
}) => {
  if (!p1Action || !p2Action) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 shadow-lg text-slate-400 text-xs">
        Select a cell in the heatmap to inspect its post-turn outcome.
      </div>
    );
  }

  const score = summary?.score ?? 0;
  const p1Favored = score > 0.05;
  const p2Favored = score < -0.05;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 shadow-lg flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 text-sky-400" />
          <span>Cell Inspector [Row {selectedCell.i + 1}, Col {selectedCell.j + 1}]</span>
        </h4>
        {isPlayed && (
          <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold border border-amber-500/50 text-[10px] uppercase flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-amber-400" />
            Played In Match
          </span>
        )}
      </div>

      {/* Selected Choices Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
        <div className="p-2.5 rounded-lg bg-slate-950 border border-cyan-950 flex flex-col gap-1">
          <span className="text-[10px] uppercase font-bold text-cyan-400">{p1Name} (P1 Action)</span>
          <span className="font-semibold text-slate-100">{p1Action.label}</span>
          <code className="text-[10px] font-mono text-slate-400 truncate">{p1Action.id}</code>
        </div>

        <div className="p-2.5 rounded-lg bg-slate-950 border border-rose-950 flex flex-col gap-1">
          <span className="text-[10px] uppercase font-bold text-rose-400">{p2Name} (P2 Action)</span>
          <span className="font-semibold text-slate-100">{p2Action.label}</span>
          <code className="text-[10px] font-mono text-slate-400 truncate">{p2Action.id}</code>
        </div>
      </div>

      {/* Score Banner */}
      <div className={`p-3 rounded-lg border flex items-center justify-between ${
        p1Favored
          ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200'
          : p2Favored
          ? 'bg-rose-950/30 border-rose-800/60 text-rose-200'
          : 'bg-slate-950 border-slate-800 text-slate-300'
      }`}>
        <div>
          <div className="text-[10px] uppercase font-bold text-slate-400">Projected 1-Turn Payoff</div>
          <div className="text-lg font-mono font-bold">
            {score > 0 ? `+${score.toFixed(3)}` : score.toFixed(3)}
          </div>
        </div>
        <div className="text-right text-xs">
          <span className="font-medium">
            {p1Favored ? `Advantage: ${p1Name} (P1)` : p2Favored ? `Advantage: ${p2Name} (P2)` : 'Even Outcome'}
          </span>
        </div>
      </div>

      {/* Outcomes & KOs */}
      <div className="flex flex-col gap-1.5 text-xs">
        {/* KOs */}
        {(summary?.p1KOs.length || 0) > 0 || (summary?.p2KOs.length || 0) > 0 ? (
          <div className="flex flex-wrap gap-2">
            {summary?.p1KOs.map((mon, idx) => (
              <span key={idx} className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[11px] flex items-center gap-1 font-medium">
                <Skull className="w-3 h-3 text-rose-400" />
                {p1Name} KO: {mon}
              </span>
            ))}
            {summary?.p2KOs.map((mon, idx) => (
              <span key={idx} className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[11px] flex items-center gap-1 font-medium">
                <Skull className="w-3 h-3 text-emerald-400" />
                {p2Name} KO: {mon}
              </span>
            ))}
          </div>
        ) : (
          <div className="text-slate-400 text-[11px] flex items-center gap-1">
            <span>No Pokémon fainted in this turn branch.</span>
          </div>
        )}

        {/* Notes / Field Changes */}
        {summary?.notes && (
          <div className="p-2 rounded bg-slate-950 border border-slate-800 text-[11px] text-sky-300 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 text-sky-400" />
            <span>Field events: {summary.notes}</span>
          </div>
        )}

        {/* Damage Calculations (@smogon/calc) */}
        {summary?.calcDescs && summary.calcDescs.length > 0 && (
          <div className="flex flex-col gap-1.5 pt-2 border-t border-slate-800/80">
            <div className="text-[10px] uppercase font-bold tracking-wider text-slate-400 flex items-center gap-1.5">
              <Swords className="w-3.5 h-3.5 text-amber-400" />
              <span>Damage Calculations (@smogon/calc)</span>
            </div>
            <div className="flex flex-col gap-1.5">
              {summary.calcDescs.map((desc, idx) => (
                <div
                  key={idx}
                  className="p-2 rounded bg-slate-950 border border-amber-950/40 text-[11px] font-mono text-amber-200/90 leading-relaxed"
                >
                  {desc}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
