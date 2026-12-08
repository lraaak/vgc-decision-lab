import React, { useState } from 'react';
import { TurnLog } from '../types';
import { PokemonSprite } from './PokemonSprite';
import { CheckCircle2, Sparkles, Swords, Zap, Wind, Shield } from 'lucide-react';

interface TopRecommendationsProps {
  turnLog: TurnLog;
  p1Name: string;
  p2Name: string;
}

interface RankedAction {
  index: number;
  id: string;
  label: string;
  prob: number;
  isPlayed: boolean;
  expectedPayoff: number;
  evLoss: number;
  grade: 'Best' | 'Inaccuracy' | 'Blunder';
  bestCasePayoff: number;
  worstCasePayoff: number;
  slot1Text: string;
  slot2Text: string;
  hasMega: boolean;
  hasProtect: boolean;
  hasFakeOut: boolean;
  hasTailwind: boolean;
  hasSwitch: boolean;
  topOpponentResponse: {
    index: number;
    label: string;
    prob: number;
    cellScore: number;
  };
}

function parseActionBadges(label: string) {
  const parts = label.split(' + ');
  const slot1 = parts[0] || label;
  const slot2 = parts[1] || '';

  const lower = label.toLowerCase();
  return {
    slot1Text: slot1,
    slot2Text: slot2,
    hasMega: lower.includes('mega'),
    hasProtect: lower.includes('protect') || lower.includes('spiky shield') || lower.includes('detect') || lower.includes('wide guard'),
    hasFakeOut: lower.includes('fake out'),
    hasTailwind: lower.includes('tailwind'),
    hasSwitch: lower.includes('switch')
  };
}

export const TopRecommendations: React.FC<TopRecommendationsProps> = ({
  turnLog,
  p1Name,
  p2Name
}) => {
  const [topCount, setTopCount] = useState<3 | 5 | 8>(3);
  const [activeSide, setActiveSide] = useState<'p1' | 'p2'>('p1');

  const { p1Actions, p2Actions, payoffMatrix, chosenP1Index, chosenP2Index } = turnLog;

  // Calculate opponent probability vectors
  const p1Probs = p1Actions.map(a => a.prob);
  const p2Probs = p2Actions.map(a => a.prob);

  // Top opponent action indices
  const topP2OpponentIdx = p2Probs.indexOf(Math.max(...p2Probs));
  const topP1OpponentIdx = p1Probs.indexOf(Math.max(...p1Probs));

  // Build ranked actions for P1
  const rankedP1: RankedAction[] = p1Actions.map((act, i) => {
    const row = payoffMatrix[i] || [];
    let expected = 0;
    row.forEach((score, j) => {
      expected += score * (p2Probs[j] ?? 0);
    });

    const bestCase = row.length ? Math.max(...row) : 0;
    const worstCase = row.length ? Math.min(...row) : 0;
    const badges = parseActionBadges(act.label);
    const evLoss = act.evLoss !== undefined ? act.evLoss : Number((expected - turnLog.gameValue).toFixed(4));
    const grade: 'Best' | 'Inaccuracy' | 'Blunder' =
      evLoss >= -0.02 || act.prob >= 0.1 ? 'Best' : evLoss >= -0.10 ? 'Inaccuracy' : 'Blunder';

    return {
      index: i,
      id: act.id,
      label: act.label,
      prob: act.prob,
      isPlayed: i === chosenP1Index,
      expectedPayoff: expected,
      evLoss,
      grade,
      bestCasePayoff: bestCase,
      worstCasePayoff: worstCase,
      ...badges,
      topOpponentResponse: {
        index: topP2OpponentIdx,
        label: p2Actions[topP2OpponentIdx]?.label || 'Opponent Counter',
        prob: p2Actions[topP2OpponentIdx]?.prob || 0,
        cellScore: row[topP2OpponentIdx] ?? 0
      }
    };
  });

  // Build ranked actions for P2 (payoff inverted for P2 perspective)
  const rankedP2: RankedAction[] = p2Actions.map((act, j) => {
    let expectedP2 = 0;
    const colScores: number[] = [];
    payoffMatrix.forEach((row, i) => {
      const score = row[j] ?? 0;
      colScores.push(-score); // P2 maximizes -score
      expectedP2 += (-score) * (p1Probs[i] ?? 0);
    });

    const bestCase = colScores.length ? Math.max(...colScores) : 0;
    const worstCase = colScores.length ? Math.min(...colScores) : 0;
    const badges = parseActionBadges(act.label);
    const evLoss = Number((expectedP2 - (-turnLog.gameValue)).toFixed(4));
    const grade: 'Best' | 'Inaccuracy' | 'Blunder' =
      evLoss >= -0.02 || act.prob >= 0.1 ? 'Best' : evLoss >= -0.10 ? 'Inaccuracy' : 'Blunder';

    return {
      index: j,
      id: act.id,
      label: act.label,
      prob: act.prob,
      isPlayed: j === chosenP2Index,
      expectedPayoff: expectedP2,
      evLoss,
      grade,
      bestCasePayoff: bestCase,
      worstCasePayoff: worstCase,
      ...badges,
      topOpponentResponse: {
        index: topP1OpponentIdx,
        label: p1Actions[topP1OpponentIdx]?.label || 'Opponent Counter',
        prob: p1Actions[topP1OpponentIdx]?.prob || 0,
        cellScore: -(payoffMatrix[topP1OpponentIdx]?.[j] ?? 0)
      }
    };
  });

  // Primary sorting: Nash probability first, then expected payoff
  const sortedP1 = [...rankedP1].sort((a, b) => {
    if (Math.abs(b.prob - a.prob) > 0.001) return b.prob - a.prob;
    return b.expectedPayoff - a.expectedPayoff;
  });

  const sortedP2 = [...rankedP2].sort((a, b) => {
    if (Math.abs(b.prob - a.prob) > 0.001) return b.prob - a.prob;
    return b.expectedPayoff - a.expectedPayoff;
  });

  const currentList = activeSide === 'p1' ? sortedP1.slice(0, topCount) : sortedP2.slice(0, topCount);
  const isP1 = activeSide === 'p1';

  // Get active mon names for sprites
  const activeMons = isP1 ? turnLog.boardBefore.p1Active : turnLog.boardBefore.p2Active;
  const mon1 = activeMons[0];
  const mon2 = activeMons[1];

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-lg flex flex-col gap-4">
      {/* Header with Side Toggle and Top 3 / Top 5 selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-sky-500/20 text-sky-400 border border-sky-500/30">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <span>Top Recommended Plays</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-semibold">
                Turn {turnLog.turn}
              </span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Optimal Nash choices filtered and ranked for quick decision making
            </p>
          </div>
        </div>

        {/* Controls: Player Side Switcher & Top N Pill */}
        <div className="flex items-center gap-3">
          {/* Side Switcher */}
          <div className="flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-xs">
            <button
              onClick={() => setActiveSide('p1')}
              className={`px-3 py-1 rounded-md font-semibold transition-all ${
                isP1
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {p1Name} (P1)
            </button>
            <button
              onClick={() => setActiveSide('p2')}
              className={`px-3 py-1 rounded-md font-semibold transition-all ${
                !isP1
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {p2Name} (P2)
            </button>
          </div>

          {/* Top 3 vs Top 5 Toggle */}
          <div className="flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-xs">
            <button
              onClick={() => setTopCount(3)}
              className={`px-2.5 py-1 rounded-md font-mono font-bold transition-all ${
                topCount === 3
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Top 3
            </button>
            <button
              onClick={() => setTopCount(5)}
              className={`px-2.5 py-1 rounded-md font-mono font-bold transition-all ${
                topCount === 5
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Top 5
            </button>
            <button
              onClick={() => setTopCount(8)}
              className={`px-2.5 py-1 rounded-md font-mono font-bold transition-all ${
                topCount === 8
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              All 8
            </button>
          </div>
        </div>
      </div>

      {/* Recommended Play Cards */}
      <div className="flex flex-col gap-3">
        {currentList.map((item, rank) => {
          const rankNum = rank + 1;
          const probPct = (item.prob * 100).toFixed(1);
          const isPrimary = rank === 0 && item.prob > 0.4;

          return (
            <div
              key={item.id}
              className={`rounded-xl border p-4 transition-all ${
                item.isPlayed
                  ? 'bg-gradient-to-r from-amber-950/20 to-slate-900 border-amber-500/60 shadow-md ring-1 ring-amber-500/30'
                  : isPrimary
                  ? isP1
                    ? 'bg-gradient-to-r from-cyan-950/20 to-slate-900 border-cyan-500/60 shadow-md'
                    : 'bg-gradient-to-r from-rose-950/20 to-slate-900 border-rose-500/60 shadow-md'
                  : 'bg-slate-950/60 border-slate-800/80 hover:border-slate-700'
              }`}
            >
              {/* Card Header: Rank, Tags, Prob Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2">
                  {/* Rank Badge */}
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center font-black text-xs ${
                      rankNum === 1
                        ? 'bg-amber-400 text-slate-950 shadow-sm'
                        : rankNum === 2
                        ? 'bg-slate-300 text-slate-950'
                        : rankNum === 3
                        ? 'bg-amber-700 text-amber-100'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    #{rankNum}
                  </span>

                  <span className="font-bold text-sm text-slate-100">
                    {item.label}
                  </span>

                  {item.isPlayed && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/50 text-[10px] uppercase font-bold flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-amber-400" />
                      Played in Match
                    </span>
                  )}
                </div>

                {/* Probability & EV Loss Metric Pills */}
                <div className="flex items-center gap-2.5">
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                      item.grade === 'Best'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                        : item.grade === 'Inaccuracy'
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                        : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                    }`}
                  >
                    {item.grade} ({item.evLoss >= -0.0005 ? '0.00 EV' : `${item.evLoss.toFixed(2)} EV`})
                  </span>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold mr-1.5">Nash Weight</span>
                    <span
                      className={`text-sm font-mono font-bold ${
                        item.prob > 0.25
                          ? isP1 ? 'text-cyan-400' : 'text-rose-400'
                          : 'text-slate-300'
                      }`}
                    >
                      {probPct}%
                    </span>
                  </div>
                </div>
              </div>

              {/* Visual Probability Bar */}
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mb-3">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isP1 ? 'bg-cyan-400' : 'bg-rose-500'
                  }`}
                  style={{ width: `${Math.max(2, item.prob * 100)}%` }}
                />
              </div>

              {/* Slot 1 & Slot 2 Actions Breakdown */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mb-3">
                {/* Slot 1 Pokémon & Action */}
                <div className="flex items-center gap-2.5 p-2 rounded-lg bg-slate-900 border border-slate-800/80">
                  {mon1 && (
                    <div className="w-8 h-8 rounded bg-slate-950 flex items-center justify-center p-0.5 shrink-0 border border-slate-800">
                      <PokemonSprite name={mon1.species || mon1.name} isMega={mon1.isMega} className="w-7 h-7" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] text-slate-400 font-semibold truncate">
                      {mon1 ? mon1.name : 'Slot 1'}
                    </div>
                    <div className="text-xs font-bold text-slate-200 truncate">
                      {item.slot1Text}
                    </div>
                  </div>
                </div>

                {/* Slot 2 Pokémon & Action */}
                <div className="flex items-center gap-2.5 p-2 rounded-lg bg-slate-900 border border-slate-800/80">
                  {mon2 && (
                    <div className="w-8 h-8 rounded bg-slate-950 flex items-center justify-center p-0.5 shrink-0 border border-slate-800">
                      <PokemonSprite name={mon2.species || mon2.name} isMega={mon2.isMega} className="w-7 h-7" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] text-slate-400 font-semibold truncate">
                      {mon2 ? mon2.name : 'Slot 2'}
                    </div>
                    <div className="text-xs font-bold text-slate-200 truncate">
                      {item.slot2Text || item.slot1Text}
                    </div>
                  </div>
                </div>
              </div>

              {/* Strategic Insights & Tactical Tags */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-slate-800/60">
                {/* Tactical Badges */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {item.hasMega && (
                    <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[10px] font-bold flex items-center gap-1">
                      <Sparkles className="w-2.5 h-2.5" /> Mega
                    </span>
                  )}
                  {item.hasProtect && (
                    <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/40 text-[10px] font-bold flex items-center gap-1">
                      <Shield className="w-2.5 h-2.5" /> Protect
                    </span>
                  )}
                  {item.hasFakeOut && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold flex items-center gap-1">
                      <Zap className="w-2.5 h-2.5" /> Fake Out
                    </span>
                  )}
                  {item.hasTailwind && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold flex items-center gap-1">
                      <Wind className="w-2.5 h-2.5" /> Tailwind
                    </span>
                  )}
                  {item.hasSwitch && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 text-[10px] font-bold">
                      Switch
                    </span>
                  )}
                </div>

                {/* Anticipated Counterplay */}
                <div className="flex items-center gap-3 text-[11px] text-slate-400">
                  <div className="flex items-center gap-1">
                    <span className="text-slate-400">Expected Score:</span>
                    <span className={`font-mono font-bold ${item.expectedPayoff >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {item.expectedPayoff > 0 ? `+${item.expectedPayoff.toFixed(2)}` : item.expectedPayoff.toFixed(2)}
                    </span>
                  </div>

                  <div className="hidden sm:flex items-center gap-1 text-slate-400 truncate max-w-xs">
                    <Swords className="w-3 h-3 text-slate-400 shrink-0" />
                    <span>Counters:</span>
                    <span className="text-slate-300 font-medium truncate" title={item.topOpponentResponse.label}>
                      {item.topOpponentResponse.label}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
