import React from 'react';
import { NashStrategyAction } from '../types';

interface PayoffHeatmapProps {
  p1Actions: NashStrategyAction[];
  p2Actions: NashStrategyAction[];
  payoffMatrix: number[][];
  chosenP1Index: number;
  chosenP2Index: number;
  selectedCell: { i: number; j: number };
  onSelectCell: (i: number, j: number) => void;
}

/**
 * Returns a CSS background color for a payoff in [-1.0, 1.0].
 * Red (-1.0) -> Dark Neutral (0.0) -> Green (+1.0)
 */
function getCellBg(score: number): string {
  // Clamped in [-1, 1]
  const val = Math.max(-1, Math.min(1, score));

  if (val > 0) {
    // Green scale
    const intensity = Math.min(1, val * 1.5);
    return `rgba(16, 185, 129, ${0.15 + intensity * 0.7})`;
  } else if (val < 0) {
    // Red scale
    const intensity = Math.min(1, Math.abs(val) * 1.5);
    return `rgba(239, 68, 68, ${0.15 + intensity * 0.7})`;
  }
  return 'rgba(51, 65, 85, 0.4)';
}

export const PayoffHeatmap: React.FC<PayoffHeatmapProps> = ({
  p1Actions,
  p2Actions,
  payoffMatrix,
  chosenP1Index,
  chosenP2Index,
  selectedCell,
  onSelectCell
}) => {
  const m = p1Actions.length;
  const n = p2Actions.length;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 shadow-lg overflow-x-auto">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
          <span>🎮 1-Turn Payoff Heatmap</span>
          <span className="text-xs font-normal text-slate-400">({m}×{n} Joint Actions)</span>
        </h3>
        <div className="flex items-center gap-3 text-xs text-slate-400">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-emerald-500/80 inline-block"></span>
            <span>+1.0 (P1 Win)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-slate-700 inline-block"></span>
            <span>0.0 (Even)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-rose-500/80 inline-block"></span>
            <span>-1.0 (P2 Win)</span>
          </div>
        </div>
      </div>

      <div className="inline-block min-w-full">
        {/* Table Container */}
        <table className="border-collapse table-fixed w-full">
          <thead>
            <tr>
              {/* Top-left corner */}
              <th className="w-48 p-2 text-left text-xs font-bold text-slate-400 bg-slate-950/60 border border-slate-800 rounded-tl-lg">
                P1 (Row) \ P2 (Col)
              </th>
              {p2Actions.map((act, j) => {
                const isChosenCol = j === chosenP2Index;
                return (
                  <th
                    key={j}
                    className={`p-1.5 text-center text-[11px] font-medium border border-slate-800 transition-colors ${
                      isChosenCol ? 'bg-rose-950/40 text-rose-300 border-rose-700/60 font-bold' : 'bg-slate-950/40 text-slate-300'
                    }`}
                    title={act.label}
                  >
                    <div className="truncate max-w-[90px] mx-auto">{act.label}</div>
                    <div className={`text-[10px] font-mono mt-0.5 ${act.prob > 0.05 ? 'text-amber-400 font-bold' : 'text-slate-400'}`}>
                      {(act.prob * 100).toFixed(1)}%
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {p1Actions.map((a1, i) => {
              const isChosenRow = i === chosenP1Index;
              return (
                <tr key={i}>
                  {/* Row Header (P1 action) */}
                  <th
                    className={`p-2 text-left text-[11px] border border-slate-800 transition-colors ${
                      isChosenRow ? 'bg-cyan-950/40 text-cyan-300 border-cyan-700/60 font-bold' : 'bg-slate-950/40 text-slate-300'
                    }`}
                    title={a1.label}
                  >
                    <div className="truncate max-w-[190px]">{a1.label}</div>
                    <div className={`text-[10px] font-mono mt-0.5 ${a1.prob > 0.05 ? 'text-amber-400 font-bold' : 'text-slate-400'}`}>
                      {(a1.prob * 100).toFixed(1)}%
                    </div>
                  </th>

                  {/* Matrix Cells */}
                  {p2Actions.map((_, j) => {
                    const score = payoffMatrix[i]?.[j] ?? 0;
                    const isChosenCell = i === chosenP1Index && j === chosenP2Index;
                    const isSelected = i === selectedCell.i && j === selectedCell.j;

                    return (
                      <td
                        key={j}
                        onClick={() => onSelectCell(i, j)}
                        style={{ backgroundColor: getCellBg(score) }}
                        className={`p-2 text-center text-xs font-mono font-medium cursor-pointer transition-all border ${
                          isSelected
                            ? 'border-white ring-2 ring-white/80 z-20 shadow-md font-bold text-white scale-[1.03]'
                            : isChosenCell
                            ? 'border-amber-400 ring-2 ring-amber-400/80 z-10 font-bold text-amber-200'
                            : 'border-slate-800/80 hover:border-slate-400 text-slate-100 hover:scale-[1.02]'
                        }`}
                      >
                        <div className="flex flex-col items-center justify-center">
                          <span>{score > 0 ? `+${score.toFixed(2)}` : score.toFixed(2)}</span>
                          {isChosenCell && (
                            <span className="text-[9px] uppercase tracking-tighter px-1 rounded bg-amber-500 text-slate-950 font-black mt-0.5">
                              Played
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
  );
};
