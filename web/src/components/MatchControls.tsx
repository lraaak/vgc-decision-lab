import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Play, Pause, Upload, FileText, Trophy } from 'lucide-react';

interface MatchControlsProps {
  currentTurn: number;
  totalTurns: number;
  isPlaying: boolean;
  isViewingOutcome?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onFirst: () => void;
  onLast: () => void;
  onTogglePlay: () => void;
  onSelectTurn: (turn: number) => void;
  onViewOutcome?: () => void;
  availableLogs: string[];
  selectedLog: string;
  onSelectLog: (filename: string) => void;
  onFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const MatchControls: React.FC<MatchControlsProps> = ({
  currentTurn,
  totalTurns,
  isPlaying,
  isViewingOutcome = false,
  onPrev,
  onNext,
  onFirst,
  onLast,
  onTogglePlay,
  onSelectTurn,
  onViewOutcome,
  availableLogs,
  selectedLog,
  onSelectLog,
  onFileUpload
}) => {
  return (
    <div className="bg-slate-900 border-b border-slate-800 px-6 py-2.5 shadow-sm">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
        {/* Match Log Selector & File Upload */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-300 font-medium">
            <FileText className="w-4 h-4 text-sky-400" />
            <span>Match:</span>
          </div>

          <select
            value={selectedLog}
            onChange={e => onSelectLog(e.target.value)}
            className="bg-slate-950 border border-slate-800 text-slate-200 text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-sky-500 font-mono"
          >
            {availableLogs.map(log => (
              <option key={log} value={log}>
                {log}
              </option>
            ))}
          </select>

          <label className="cursor-pointer px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg border border-slate-700 flex items-center gap-1.5 transition-colors">
            <Upload className="w-3.5 h-3.5" />
            <span>Upload JSON</span>
            <input
              type="file"
              accept=".json"
              className="hidden"
              onChange={onFileUpload}
            />
          </label>
        </div>

        {/* Turn Stepper Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={onFirst}
            disabled={!isViewingOutcome && currentTurn <= 1}
            title="First Turn (Home)"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 transition-colors"
          >
            <ChevronsLeft className="w-4 h-4" />
          </button>
          <button
            onClick={onPrev}
            disabled={!isViewingOutcome && currentTurn <= 1}
            title="Previous Turn (← Left Arrow)"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <button
            onClick={onTogglePlay}
            title={isPlaying ? 'Pause Autoplay' : 'Play Slideshow'}
            className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? 'Pause' : 'Autoplay'}</span>
          </button>

          <button
            onClick={onNext}
            disabled={isViewingOutcome}
            title="Next Turn (→ Right Arrow)"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            onClick={onLast}
            disabled={isViewingOutcome || currentTurn >= totalTurns}
            title="Last Turn (End)"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 transition-colors"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>

          {/* Dedicated Final Result Button */}
          {onViewOutcome && (
            <button
              onClick={onViewOutcome}
              title="View Final Match Result & Fainted Pokemon"
              className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all border ${
                isViewingOutcome
                  ? 'bg-amber-400 text-slate-950 border-amber-400 shadow-md font-black ring-1 ring-amber-300'
                  : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-slate-700'
              }`}
            >
              <Trophy className="w-3.5 h-3.5 text-amber-400" />
              <span>Result</span>
            </button>
          )}

          {/* Quick Turn Scrubber */}
          <div className="flex items-center gap-2 ml-3">
            <input
              type="range"
              min={1}
              max={Math.max(1, totalTurns)}
              value={currentTurn}
              onChange={e => onSelectTurn(parseInt(e.target.value, 10))}
              className="w-28 accent-sky-500 cursor-pointer"
            />
            <span className="text-xs font-mono font-bold text-slate-300 w-20 text-right">
              {isViewingOutcome ? '🏆 FINAL' : `T${currentTurn}/${totalTurns}`}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
