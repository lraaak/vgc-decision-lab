import React from 'react';
import { PokemonSetData } from '../types';
import { PokemonStatCard } from './PokemonStatCard';
import { X } from 'lucide-react';

interface PokemonStatsModalProps {
  pokemon: PokemonSetData | null;
  isOpen: boolean;
  onClose: () => void;
}

export const PokemonStatsModal: React.FC<PokemonStatsModalProps> = ({
  pokemon,
  isOpen,
  onClose
}) => {
  if (!isOpen || !pokemon) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-md">
        {/* Close button */}
        <button
          onClick={onClose}
          className="absolute -top-3 -right-3 z-10 w-8 h-8 rounded-full bg-slate-800 text-slate-300 hover:text-white border border-slate-700 flex items-center justify-center shadow-lg transition-all active:scale-95"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Spread Lab Stat Card */}
        <PokemonStatCard pokemon={pokemon} />
      </div>
    </div>
  );
};
