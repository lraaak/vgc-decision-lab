/**
 * Pokémon elemental type color definitions matching the Spread Lab / VGC aesthetic.
 */

export interface TypeColorStyle {
  bg: string;
  text: string;
  border: string;
  accent: string;
  glow: string;
  hex: string;
}

export const TYPE_COLORS: Record<string, TypeColorStyle> = {
  Normal: {
    bg: 'bg-stone-500/20',
    text: 'text-stone-300',
    border: 'border-stone-500/50',
    accent: 'bg-stone-400',
    glow: 'rgba(168, 167, 122, 0.4)',
    hex: '#A8A77A'
  },
  Fire: {
    bg: 'bg-orange-500/20',
    text: 'text-orange-400',
    border: 'border-orange-500/50',
    accent: 'bg-orange-500',
    glow: 'rgba(238, 129, 48, 0.5)',
    hex: '#EE8130'
  },
  Water: {
    bg: 'bg-sky-500/20',
    text: 'text-sky-400',
    border: 'border-sky-500/50',
    accent: 'bg-sky-500',
    glow: 'rgba(99, 144, 240, 0.5)',
    hex: '#6390F0'
  },
  Electric: {
    bg: 'bg-yellow-500/20',
    text: 'text-yellow-300',
    border: 'border-yellow-500/50',
    accent: 'bg-yellow-400',
    glow: 'rgba(247, 208, 44, 0.5)',
    hex: '#F7D02C'
  },
  Grass: {
    bg: 'bg-emerald-500/20',
    text: 'text-emerald-400',
    border: 'border-emerald-500/50',
    accent: 'bg-emerald-500',
    glow: 'rgba(122, 199, 76, 0.5)',
    hex: '#7AC74C'
  },
  Ice: {
    bg: 'bg-cyan-400/20',
    text: 'text-cyan-300',
    border: 'border-cyan-400/50',
    accent: 'bg-cyan-400',
    glow: 'rgba(150, 217, 214, 0.5)',
    hex: '#96D9D6'
  },
  Fighting: {
    bg: 'bg-red-700/20',
    text: 'text-red-400',
    border: 'border-red-600/50',
    accent: 'bg-red-600',
    glow: 'rgba(194, 46, 40, 0.5)',
    hex: '#C22E28'
  },
  Poison: {
    bg: 'bg-fuchsia-600/20',
    text: 'text-fuchsia-300',
    border: 'border-fuchsia-500/50',
    accent: 'bg-fuchsia-500',
    glow: 'rgba(163, 62, 161, 0.5)',
    hex: '#A33EA1'
  },
  Ground: {
    bg: 'bg-amber-600/20',
    text: 'text-amber-400',
    border: 'border-amber-600/50',
    accent: 'bg-amber-600',
    glow: 'rgba(226, 191, 101, 0.5)',
    hex: '#E2BF65'
  },
  Flying: {
    bg: 'bg-indigo-400/20',
    text: 'text-indigo-300',
    border: 'border-indigo-400/50',
    accent: 'bg-indigo-400',
    glow: 'rgba(169, 143, 243, 0.5)',
    hex: '#A98FF3'
  },
  Psychic: {
    bg: 'bg-pink-500/20',
    text: 'text-pink-300',
    border: 'border-pink-500/50',
    accent: 'bg-pink-500',
    glow: 'rgba(249, 85, 135, 0.5)',
    hex: '#F95587'
  },
  Bug: {
    bg: 'bg-lime-500/20',
    text: 'text-lime-300',
    border: 'border-lime-500/50',
    accent: 'bg-lime-500',
    glow: 'rgba(166, 185, 26, 0.5)',
    hex: '#A6B91A'
  },
  Rock: {
    bg: 'bg-stone-600/20',
    text: 'text-stone-300',
    border: 'border-stone-500/50',
    accent: 'bg-stone-500',
    glow: 'rgba(182, 161, 54, 0.5)',
    hex: '#B6A136'
  },
  Ghost: {
    bg: 'bg-purple-600/20',
    text: 'text-purple-300',
    border: 'border-purple-500/50',
    accent: 'bg-purple-500',
    glow: 'rgba(115, 87, 151, 0.6)',
    hex: '#735797'
  },
  Dragon: {
    bg: 'bg-violet-600/20',
    text: 'text-violet-300',
    border: 'border-violet-500/50',
    accent: 'bg-violet-600',
    glow: 'rgba(111, 53, 252, 0.5)',
    hex: '#6F35FC'
  },
  Dark: {
    bg: 'bg-stone-800/40',
    text: 'text-stone-200',
    border: 'border-stone-600/50',
    accent: 'bg-stone-600',
    glow: 'rgba(112, 87, 70, 0.5)',
    hex: '#705746'
  },
  Steel: {
    bg: 'bg-slate-400/20',
    text: 'text-slate-200',
    border: 'border-slate-400/50',
    accent: 'bg-slate-400',
    glow: 'rgba(183, 183, 206, 0.5)',
    hex: '#B7B7CE'
  },
  Fairy: {
    bg: 'bg-pink-400/20',
    text: 'text-pink-300',
    border: 'border-pink-400/50',
    accent: 'bg-pink-400',
    glow: 'rgba(214, 133, 173, 0.5)',
    hex: '#D685AD'
  }
};

export function getTypeColor(type?: string): TypeColorStyle {
  if (!type) return TYPE_COLORS.Normal;
  const capitalized = type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();
  return TYPE_COLORS[capitalized] || TYPE_COLORS.Normal;
}
