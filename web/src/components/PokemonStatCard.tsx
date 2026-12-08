import React from 'react';
import { PokemonSetData } from '../types';
import { PokemonSprite } from './PokemonSprite';
import { getTypeColor } from '../utils/typeColors';

interface PokemonStatCardProps {
  pokemon: PokemonSetData;
  className?: string;
  compact?: boolean;
}

export const PokemonStatCard: React.FC<PokemonStatCardProps> = ({
  pokemon,
  className = '',
  compact = false
}) => {
  const primaryType = getTypeColor(pokemon.types?.[0]);
  const secondaryType = pokemon.types?.[1] ? getTypeColor(pokemon.types[1]) : null;

  // Max stat scale for progress bars (typically ~250 for level 50)
  const maxScale = 240;

  type StatKey = 'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe';

  const statsOrder: Array<{ key: StatKey; label: string }> = [
    { key: 'hp', label: 'HP' },
    { key: 'atk', label: 'ATK' },
    { key: 'def', label: 'DEF' },
    { key: 'spa', label: 'SPA' },
    { key: 'spd', label: 'SPD' },
    { key: 'spe', label: 'SPE' }
  ];

  return (
    <div
      className={`relative bg-[#0c0d12] border border-slate-800/80 rounded-2xl overflow-hidden shadow-2xl flex flex-col transition-all duration-300 ${className}`}
      style={{
        boxShadow: `0 10px 30px -10px ${primaryType.glow}`
      }}
    >
      {/* Top Glowing Type Accent Bar */}
      <div
        className="h-1.5 w-full"
        style={{
          background: secondaryType
            ? `linear-gradient(90deg, ${primaryType.hex}, ${secondaryType.hex})`
            : primaryType.hex
        }}
      />

      {/* Card Header: Pokémon Identity */}
      <div className="p-4 sm:p-5 flex items-start gap-4 pb-3">
        {/* Sprite */}
        <div className="relative shrink-0 flex items-center justify-center p-1.5 rounded-xl bg-slate-900/60 border border-slate-800/80">
          <PokemonSprite
            name={pokemon.species || pokemon.name}
            isMega={(pokemon.species || pokemon.name).includes('Mega')}
            className="w-14 h-14 object-contain"
          />
        </div>

        {/* Identity Text */}
        <div className="flex flex-col flex-1 min-w-0">
          <h3 className="text-xl sm:text-2xl font-black text-white tracking-tight truncate leading-tight">
            {pokemon.species || pokemon.name}
          </h3>

          {/* Type Badges */}
          <div className="flex items-center gap-1.5 mt-1">
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider flex items-center gap-1 border ${primaryType.bg} ${primaryType.text} ${primaryType.border}`}
            >
              <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: primaryType.hex }} />
              {pokemon.types?.[0] || 'Normal'}
            </span>

            {secondaryType && pokemon.types?.[1] && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider flex items-center gap-1 border ${secondaryType.bg} ${secondaryType.text} ${secondaryType.border}`}
              >
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: secondaryType.hex }} />
                {pokemon.types[1]}
              </span>
            )}
          </div>

          {/* Item & Ability Subtitle */}
          <div className="text-xs text-slate-400 mt-1 truncate font-medium">
            <span className="text-slate-300">{pokemon.item || 'No Item'}</span>
            <span className="text-slate-600 mx-1.5">•</span>
            <span className="text-slate-400">{pokemon.ability || 'Ability'}</span>
          </div>
        </div>
      </div>

      {/* Stats Section */}
      <div className="px-4 sm:px-5 pb-4 flex flex-col gap-2">
        {/* Nature Banner & SP Allocation */}
        <div className="flex items-center justify-between py-1.5 border-t border-b border-slate-800/80">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="font-bold text-slate-100">{pokemon.nature}</span>
            {pokemon.plusStat && (
              <span className="text-[11px] font-mono font-bold text-amber-400">
                +{pokemon.plusStat.toUpperCase()}
              </span>
            )}
            {pokemon.minusStat && (
              <span className="text-[11px] font-mono font-medium text-slate-500">
                -{pokemon.minusStat.toUpperCase()}
              </span>
            )}
          </div>

          <div className="px-2 py-0.5 rounded bg-slate-800/70 text-slate-300 font-mono text-[11px] font-bold border border-slate-700/60">
            {pokemon.totalSP || 66}/66 <span className="text-slate-400 font-normal">SP</span>
          </div>
        </div>

        {/* Stats Table Header */}
        <div className="flex items-center text-[10px] uppercase font-bold text-slate-500 pt-1">
          <span className="w-14">Stat</span>
          <span className="flex-1 text-center">Spread Investment</span>
          <span className="w-8 text-right">SP</span>
          <span className="w-10 text-right">Stat</span>
        </div>

        {/* 6 Stat Rows */}
        <div className="flex flex-col gap-1.5">
          {statsOrder.map(({ key, label }) => {
            const isPlus = pokemon.plusStat === key;
            const isMinus = pokemon.minusStat === key;
            const spVal = pokemon.sp?.[key] || 0;
            const statVal = pokemon.stats?.[key] || 100;
            const barWidth = Math.min(100, (statVal / maxScale) * 100);

            return (
              <div key={key} className="flex items-center gap-2 text-xs">
                {/* Stat Label */}
                <div className="w-14 flex items-center gap-0.5">
                  <span
                    className={`font-mono font-bold text-[11px] ${
                      isPlus ? 'text-amber-400' : isMinus ? 'text-slate-500' : 'text-slate-300'
                    }`}
                  >
                    {label}
                  </span>
                  {isPlus && <span className="text-amber-400 font-bold text-[10px]">+</span>}
                  {isMinus && <span className="text-slate-500 font-bold text-[10px]">-</span>}
                </div>

                {/* Progress Bar */}
                <div className="flex-1 h-2 bg-slate-900 rounded-full overflow-hidden p-0.5 border border-slate-800">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${barWidth}%`,
                      backgroundColor: isPlus
                        ? '#F59E0B'
                        : isMinus
                        ? '#64748B'
                        : '#EAB308'
                    }}
                  />
                </div>

                {/* SP Column */}
                <span className="w-8 text-right font-mono text-[11px] text-slate-400 font-medium">
                  {spVal}
                </span>

                {/* Stat Value Column */}
                <span className="w-10 text-right font-mono text-[12px] font-bold text-white">
                  {statVal}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Moveset Preview (if not compact) */}
      {!compact && pokemon.moves && pokemon.moves.length > 0 && (
        <div className="px-4 sm:px-5 pb-4 pt-1 border-t border-slate-800/80">
          <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider mb-2">
            Equipped Moveset
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {pokemon.moves.map((m, idx) => {
              const moveInfo = pokemon.movesData?.[idx];
              const moveType = moveInfo ? getTypeColor(moveInfo.type) : primaryType;

              return (
                <div
                  key={idx}
                  className="p-1.5 rounded-lg bg-slate-950/80 border border-slate-800/80 flex items-center justify-between text-xs"
                >
                  <span className="font-medium text-slate-200 truncate max-w-[110px] text-[11px]">
                    {m}
                  </span>
                  {moveInfo && (
                    <span
                      className={`text-[9px] px-1 py-0.2 rounded font-bold uppercase ${moveType.text}`}
                    >
                      {moveInfo.type.slice(0, 3)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Footer Tagline */}
      <div className="px-4 py-2 bg-slate-950/90 border-t border-slate-800/80 flex items-center justify-between text-[10px] font-mono text-slate-500">
        <span className="text-amber-400/90 font-bold tracking-wider">SPREAD LAB</span>
        <span>VGC 2026 REG M-C</span>
      </div>
    </div>
  );
};
