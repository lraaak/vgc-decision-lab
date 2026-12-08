import React, { useState } from 'react';
import { getPokemonSpriteUrls } from '../utils/sprites';

interface PokemonSpriteProps {
  name: string;
  isMega?: boolean;
  className?: string;
  alt?: string;
}

export const PokemonSprite: React.FC<PokemonSpriteProps> = ({
  name,
  isMega = false,
  className = 'w-12 h-12',
  alt
}) => {
  const urls = getPokemonSpriteUrls(name, isMega);
  const [srcIndex, setSrcIndex] = useState(0);
  const [hasError, setHasError] = useState(false);

  const handleError = () => {
    if (srcIndex < urls.length - 1) {
      setSrcIndex(prev => prev + 1);
    } else {
      setHasError(true);
    }
  };

  if (hasError) {
    return (
      <div className={`flex items-center justify-center bg-slate-800/80 rounded-md text-[10px] text-slate-400 font-bold ${className}`}>
        {name.slice(0, 3).toUpperCase()}
      </div>
    );
  }

  return (
    <img
      src={urls[srcIndex]}
      alt={alt || name}
      onError={handleError}
      className={`object-contain transition-transform duration-200 ${className}`}
      loading="lazy"
    />
  );
};
