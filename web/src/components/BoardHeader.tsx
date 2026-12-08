import React from 'react';
import { BoardStateSummary, ActivePokemonSummary } from '../types';
import { PokemonSprite } from './PokemonSprite';
import { getTypeColor } from '../utils/typeColors';
import { Shield, Zap, Sparkles, Wind, Sun, CloudRain, Trophy, Crown } from 'lucide-react';

interface BoardHeaderProps {
  board: BoardStateSummary;
  p1Name: string;
  p2Name: string;
  turn: number;
  totalTurns: number;
  gameValue: number;
  winner?: 'p1' | 'p2' | 'tie';
}

function PokemonCard({ mon, isP1 }: { mon: ActivePokemonSummary; isP1: boolean }) {
  const hpPct = mon.hpPct;
  const isFainted = hpPct <= 0;
  const typeStyle = getTypeColor(mon.types?.[0]);

  // HP bar color
  let barColor = 'bg-emerald-500';
  if (hpPct <= 25) barColor = 'bg-rose-500';
  else if (hpPct <= 50) barColor = 'bg-amber-500';

  return (
    <div
      className={`p-2.5 rounded-xl border transition-all relative overflow-hidden ${
        isFainted
          ? 'bg-slate-900/40 border-slate-800 opacity-40'
          : isP1
          ? 'bg-[#0e1015] border-cyan-950 hover:border-cyan-500/50 shadow-md'
          : 'bg-[#0e1015] border-rose-950 hover:border-rose-500/50 shadow-md'
      }`}
      style={{
        borderTopColor: typeStyle.hex,
        borderTopWidth: '2px'
      }}
    >
      <div className="flex items-center gap-2 mb-1.5">
        {/* Pokémon Lead Sprite */}
        <div className="w-11 h-11 shrink-0 bg-slate-950/70 rounded-lg border border-slate-800/80 flex items-center justify-center p-0.5">
          <PokemonSprite
            name={mon.species || mon.name}
            isMega={mon.isMega}
            className="w-10 h-10 object-contain"
          />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-xs text-slate-100 truncate block">{mon.name}</span>
            <span className={`text-[11px] font-mono font-medium ml-1 ${isFainted ? 'text-rose-400 font-bold' : 'text-slate-300'}`}>
              {isFainted ? 'FAINTED' : `${hpPct}%`}
            </span>
          </div>

          <div className="flex items-center gap-1 mt-0.5">
            {mon.types?.map((t, idx) => {
              const tc = getTypeColor(t);
              return (
                <span
                  key={idx}
                  className={`text-[8px] font-black px-1.5 py-0.2 rounded-full uppercase border ${tc.bg} ${tc.text} ${tc.border}`}
                >
                  {t}
                </span>
              );
            })}

            {mon.isMega && (
              <span className="inline-flex items-center gap-0.5 px-1 py-0.2 text-[8px] font-black rounded bg-gradient-to-r from-purple-500 to-indigo-500 text-white shadow-sm">
                <Sparkles className="w-2.5 h-2.5" /> MEGA
              </span>
            )}
          </div>
        </div>
      </div>

      {/* HP Bar */}
      <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mb-1.5">
        <div
          className={`h-full ${barColor} transition-all duration-300`}
          style={{ width: `${Math.max(0, Math.min(100, hpPct))}%` }}
        />
      </div>

      {/* Badges: Status, Boosts */}
      <div className="flex flex-wrap items-center gap-1 text-[11px]">
        {mon.status && (
          <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-mono font-bold uppercase text-[10px] border border-amber-500/40">
            {mon.status}
          </span>
        )}
        {mon.boosts && Object.entries(mon.boosts).map(([stat, val]) => (
          <span
            key={stat}
            className={`px-1 py-0.2 rounded text-[10px] font-mono font-bold ${
              val > 0
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
            }`}
          >
            {val > 0 ? `+${val}` : val} {stat.toUpperCase()}
          </span>
        ))}
      </div>
    </div>
  );
}

export const BoardHeader: React.FC<BoardHeaderProps> = ({
  board,
  p1Name,
  p2Name,
  turn,
  totalTurns,
  gameValue,
  winner
}) => {
  const p1Advantage = gameValue > 0.05;
  const p2Advantage = gameValue < -0.05;
  const isFinalTurn = turn === totalTurns;

  const isP1Winner = winner === 'p1';
  const isP2Winner = winner === 'p2';

  // Count active/alive Pokémon in current snapshot
  const p1ActiveAlive = board.p1Active.filter(p => p.hpPct > 0).length;
  const p2ActiveAlive = board.p2Active.filter(p => p.hpPct > 0).length;

  return (
    <div className="bg-slate-900 border-b border-slate-800 px-6 py-3.5 shadow-md">
      <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
        {/* Player 1 Active Mons */}
        <div className={`md:col-span-4 flex flex-col gap-1.5 p-2 rounded-xl transition-all ${
          isP1Winner ? 'bg-cyan-950/20 border border-cyan-500/40 shadow-sm' : ''
        }`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-cyan-400"></span>
                {p1Name} (P1)
              </span>

              {/* Clear Winner Badge on P1 */}
              {isP1Winner && (
                <span className="px-2 py-0.5 rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 text-slate-950 text-[10px] font-black uppercase tracking-wide flex items-center gap-1 shadow-sm animate-pulse">
                  <Crown className="w-3 h-3 fill-slate-950" />
                  WINNER
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-mono text-slate-400 font-semibold">
                {p1ActiveAlive}/2 Active
              </span>

              {board.p1SideConditions.length > 0 && (
                <div className="flex gap-1">
                  {board.p1SideConditions.map((cond, idx) => (
                    <span key={idx} className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-800 flex items-center gap-1">
                      <Wind className="w-2.5 h-2.5" /> {cond}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {board.p1Active.map((mon, idx) => (
              <PokemonCard key={idx} mon={mon} isP1={true} />
            ))}
          </div>
        </div>

        {/* Center Field & Game Value Badge & Match Winner Indicator */}
        <div className="md:col-span-4 flex flex-col items-center justify-center text-center px-2">
          {/* Prominent Match Result / Turn Header */}
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Turn {turn} / {totalTurns}
            </span>

            {/* Clear Winner Callout in Center Header (Only on Final Turn) */}
            {isFinalTurn ? (
              winner && winner !== 'tie' ? (
                <span className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase flex items-center gap-1.5 shadow-sm ${
                  isP1Winner
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                }`}>
                  <Trophy className="w-3 h-3 text-amber-400" />
                  <span>Winner: <strong className="text-white">{isP1Winner ? p1Name : p2Name}</strong></span>
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px] font-bold uppercase border border-slate-700">
                  Match Result: Tie
                </span>
              )
            ) : (
              <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-400 text-[11px] font-medium flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>Battle Active</span>
              </span>
            )}
          </div>

          {/* Final Turn Banner Notification */}
          {isFinalTurn && (
            <div className="mb-2 px-3 py-1 rounded-md bg-amber-500/20 border border-amber-500/40 text-[11px] font-bold text-amber-300 flex items-center gap-1.5 animate-bounce">
              <Trophy className="w-3.5 h-3.5 text-amber-400" />
              <span>FINAL TURN — {winner ? `${winner.toUpperCase()} Victory Confirmed` : 'Game Ended'}</span>
            </div>
          )}

          {/* Game Value Bar */}
          <div className="w-full max-w-xs bg-slate-950 border border-slate-800 rounded-lg p-2 mb-2">
            <div className="flex justify-between items-center text-xs mb-1">
              <span className={`font-mono font-bold ${p1Advantage ? 'text-cyan-400' : 'text-slate-400'}`}>
                {p1Advantage ? `P1 +${gameValue.toFixed(2)}` : 'P1'}
              </span>
              <span className="text-[10px] uppercase font-bold text-slate-400">
                Nash Game Value
              </span>
              <span className={`font-mono font-bold ${p2Advantage ? 'text-rose-400' : 'text-slate-400'}`}>
                {p2Advantage ? `P2 ${gameValue.toFixed(2)}` : 'P2'}
              </span>
            </div>
            {/* Visual Value Bar */}
            <div className="w-full h-2 bg-slate-800 rounded-full relative overflow-hidden flex">
              <div className="w-1/2 h-full flex justify-end">
                {gameValue < 0 && (
                  <div
                    className="h-full bg-rose-500 rounded-l-full"
                    style={{ width: `${Math.min(100, Math.abs(gameValue) * 100)}%` }}
                  />
                )}
              </div>
              <div className="w-px h-full bg-slate-500 z-10" />
              <div className="w-1/2 h-full flex justify-start">
                {gameValue > 0 && (
                  <div
                    className="h-full bg-cyan-400 rounded-r-full"
                    style={{ width: `${Math.min(100, gameValue * 100)}%` }}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Weather & Terrain Pills */}
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {board.weather ? (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/30 flex items-center gap-1">
                {board.weather.toLowerCase().includes('sun') ? <Sun className="w-3 h-3" /> :
                 board.weather.toLowerCase().includes('rain') ? <CloudRain className="w-3 h-3" /> :
                 <Wind className="w-3 h-3" />}
                {board.weather}
              </span>
            ) : (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800/60 text-slate-400 border border-slate-700">
                Clear Weather
              </span>
            )}

            {board.terrain && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                <Zap className="w-3 h-3" />
                {board.terrain}
              </span>
            )}
          </div>
        </div>

        {/* Player 2 Active Mons */}
        <div className={`md:col-span-4 flex flex-col gap-1.5 p-2 rounded-xl transition-all ${
          isP2Winner ? 'bg-rose-950/20 border border-rose-500/40 shadow-sm' : ''
        }`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-rose-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-400"></span>
                {p2Name} (P2)
              </span>

              {/* Clear Winner Badge on P2 */}
              {isP2Winner && (
                <span className="px-2 py-0.5 rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 text-slate-950 text-[10px] font-black uppercase tracking-wide flex items-center gap-1 shadow-sm animate-pulse">
                  <Crown className="w-3 h-3 fill-slate-950" />
                  WINNER
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-mono text-slate-400 font-semibold">
                {p2ActiveAlive}/2 Active
              </span>

              {board.p2SideConditions.length > 0 && (
                <div className="flex gap-1">
                  {board.p2SideConditions.map((cond, idx) => (
                    <span key={idx} className="text-[10px] px-1.5 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-800 flex items-center gap-1">
                      <Shield className="w-2.5 h-2.5" /> {cond}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {board.p2Active.map((mon, idx) => (
              <PokemonCard key={idx} mon={mon} isP1={false} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
