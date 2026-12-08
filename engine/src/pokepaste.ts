import fs from 'fs';
import { Teams } from 'pokemon-showdown';

export type PokemonSet = {
  name: string;
  species: string;
  item: string;
  ability: string;
  moves: string[];
  nature: string;
  evs?: Record<string, number>;
  gender?: string;
  ivs?: Record<string, number>;
  shiny?: boolean;
  level?: number;
  happiness?: number;
  pokeball?: string;
  hpType?: string;
  teraType?: string;
};

/**
 * Loads raw Pokepaste text from a URL, a local file path, or returns raw string.
 */
export async function loadPokepasteText(source: string): Promise<string> {
  const trimmed = source.trim();

  // If it's a URL
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    let url = trimmed;
    if (url.includes('pokepast.es')) {
      if (!url.endsWith('/raw') && !url.endsWith('.txt')) {
        url = url.replace(/\/?$/, '/raw');
      }
    }
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch Pokepaste from ${url}: ${res.statusText}`);
    }
    return await res.text();
  }

  // If it's an existing file path
  if (fs.existsSync(trimmed)) {
    return fs.readFileSync(trimmed, 'utf-8');
  }

  // Otherwise assume it's raw Pokepaste content
  return source;
}

/**
 * Parses raw Pokepaste text into an array of Pokémon sets.
 */
export function parsePokepaste(rawText: string): PokemonSet[] {
  const team = Teams.import(rawText) as PokemonSet[];
  if (!team || team.length === 0) {
    throw new Error('Failed to parse team: No valid Pokémon found in Pokepaste.');
  }
  return team;
}

/**
 * Converts a Pokémon team array to Showdown's packed format string.
 */
export function packTeam(team: PokemonSet[]): string {
  return Teams.pack(team);
}

/**
 * Loads and packs a team from URL or file path in one step.
 */
export async function loadAndPackTeam(source: string): Promise<{ team: PokemonSet[]; packed: string }> {
  const text = await loadPokepasteText(source);
  const team = parsePokepaste(text);
  const packed = packTeam(team);
  return { team, packed };
}
