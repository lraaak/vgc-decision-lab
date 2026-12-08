import React from 'react';
import { NashStrategyAction, TurnGrade } from '../types';
import { CheckCircle2, AlertCircle, AlertTriangle, ShieldAlert } from 'lucide-react';

interface StrategySidebarProps {
  p1Actions: NashStrategyAction[];
  p2Actions: NashStrategyAction[];
  p1Name: string;
  p2Name: string;
  chosenP1Index: number;
  chosenP2Index: number;
  gameValue: number;
  grade?: TurnGrade;
  evLoss?: number;
  bestCounterIndex?: number;
  bestCounterLabel?: string;
}

function StrategyList({
  title,
  actions,
  chosenIndex,
  colorScheme
}: {
  title: string;
  actions: NashStrategyAction[];
  chosenIndex: number;
  colorScheme: 'cyan' | 'rose';
}) {
  const isCyan = colorScheme === 'cyan';

  // Sort by probability descending
  const sorted = [...actions]
    .map((act, origIdx) => ({ ...act, origIdx }))
    .sort((a, b) => b.prob - a.prob);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className={`text-xs font-bold uppercase tracking-wider ${isCyan ? 'text-cyan-400' : 'text-rose-400'}`}>
          {title} Nash Weights
        </span>
        <span className="text-[11px] text-slate-400">
          Mixed Strategy ({actions.filter(a => a.prob > 0.01).length} active)
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        {sorted.map(act => {
          const isChosen = act.origIdx === chosenIndex;
          const pct = (act.prob * 100).toFixed(1);
          const hasWeight = act.prob >= 0.01;

          return (
            <div
              key={act.id}
              className={`p-2 rounded-lg border transition-all text-xs ${
                isChosen
                  ? isCyan
                    ? 'bg-cyan-950/40 border-cyan-500/80 shadow-sm'
                    : 'bg-rose-950/40 border-rose-500/80 shadow-sm'
                  : hasWeight
                  ? 'bg-slate-900 border-slate-800 text-slate-200'
                  : 'bg-slate-900/30 border-slate-800/40 text-slate-400 opacity-60'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-1.5 truncate max-w-[210px]">
                  {isChosen && (
                    <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${isCyan ? 'text-cyan-400' : 'text-rose-400'}`} />
                  )}
                  <span className={`truncate font-medium ${isChosen ? 'font-bold text-white' : ''}`}>
                    {act.label}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {act.evLoss !== undefined && isCyan && (
                    <span
                      className={`text-[10px] font-mono font-semibold px-1.5 py-0.2 rounded ${
                        act.evLoss >= -0.02
                          ? 'text-emerald-400 bg-emerald-500/10'
                          : act.evLoss >= -0.10
                          ? 'text-amber-400 bg-amber-500/10'
                          : 'text-rose-400 bg-rose-500/15'
                      }`}
                    >
                      {act.evLoss >= -0.001 ? '0.00 EV' : `${act.evLoss.toFixed(2)} EV`}
                    </span>
                  )}
                  <span className={`font-mono font-bold ${hasWeight ? (isCyan ? 'text-cyan-300' : 'text-rose-300') : 'text-slate-400'}`}>
                    {pct}%
                  </span>
                </div>
              </div>

              {/* Probability Bar */}
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isCyan ? 'bg-cyan-400' : 'bg-rose-500'
                  }`}
                  style={{ width: `${Math.min(100, act.prob * 100)}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const StrategySidebar: React.FC<StrategySidebarProps> = ({
  p1Actions,
  p2Actions,
  p1Name,
  p2Name,
  chosenP1Index,
  chosenP2Index,
  gameValue,
  grade,
  evLoss,
  bestCounterLabel
}) => {
  const currentGrade: TurnGrade = grade || 'Best';
  const currentEVLoss = evLoss ?? 0;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 shadow-lg flex flex-col gap-5">
      {/* Turn Grading Banner */}
      <div className="p-3 rounded-lg border bg-slate-950/70 border-slate-800 flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            P1 Decision Quality
          </span>
          {/* Grade Badge */}
          {currentGrade === 'Best' && (
            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/50 text-[11px] flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              Best Move
            </span>
          )}
          {currentGrade === 'Inaccuracy' && (
            <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold border border-amber-500/50 text-[11px] flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5 text-amber-400" />
              Inaccuracy
            </span>
          )}
          {currentGrade === 'Blunder' && (
            <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold border border-rose-500/50 text-[11px] flex items-center gap-1 animate-pulse">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
              Blunder
            </span>
          )}
        </div>

        <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-800/80">
          <div className="flex items-center gap-1 text-slate-400">
            <span>Expected Value Loss:</span>
            <span className={`font-mono font-bold ${
              currentEVLoss >= -0.02
                ? 'text-emerald-400'
                : currentEVLoss >= -0.10
                ? 'text-amber-400'
                : 'text-rose-400'
            }`}>
              {currentEVLoss >= 0 ? '±0.000 EV' : `${currentEVLoss.toFixed(3)} EV`}
            </span>
          </div>
          <div className="text-slate-400 text-[11px]">
            Game Val: <span className="font-mono text-slate-300">{gameValue > 0 ? `+${gameValue.toFixed(3)}` : gameValue.toFixed(3)}</span>
          </div>
        </div>

        {/* Punishing Counter-Play Warning (for Inaccuracies & Blunders) */}
        {(currentGrade === 'Inaccuracy' || currentGrade === 'Blunder') && bestCounterLabel && (
          <div className="mt-1 p-2 rounded bg-rose-950/40 border border-rose-500/40 flex items-start gap-2 text-xs">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="flex flex-col gap-0.5">
              <span className="text-[10px] uppercase font-bold text-rose-300">Punished By Opponent:</span>
              <span className="text-slate-200 font-medium">{bestCounterLabel}</span>
              <span className="text-[10px] text-slate-400">Minimizes P1 game equity against this move.</span>
            </div>
          </div>
        )}
      </div>

      {/* P1 Strategies */}
      <StrategyList
        title={`${p1Name} (P1)`}
        actions={p1Actions}
        chosenIndex={chosenP1Index}
        colorScheme="cyan"
      />

      <div className="w-full h-px bg-slate-800" />

      {/* P2 Strategies */}
      <StrategyList
        title={`${p2Name} (P2)`}
        actions={p2Actions}
        chosenIndex={chosenP2Index}
        colorScheme="rose"
      />
    </div>
  );
};
