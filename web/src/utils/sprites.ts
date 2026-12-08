/**
 * Formats a Pokémon species name into Showdown's sprite ID format:
 * e.g., "Salamence-Mega" -> "salamence-mega"
 *       "Garchomp-Mega-Z" -> "garchomp-megaz"
 *       "Ogerpon-Wellspring" -> "ogerpon-wellspring"
 */
export function toSpriteId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-z$/, 'z');
}

/**
 * Returns prioritized sprite URLs for a given Pokémon name and Mega status.
 * Primary: Showdown animated/Gen 5 sprites (includes all Mega forms & Champions additions)
 * Secondary: PokeAPI CDN
 */
export function getPokemonSpriteUrls(name: string, isMega = false): string[] {
  let cleanName = name;
  if (isMega && !cleanName.toLowerCase().includes('mega')) {
    cleanName = `${cleanName}-Mega`;
  }
  const id = toSpriteId(cleanName);
  const baseId = toSpriteId(name.replace(/-Mega(-[A-Z])?/i, ''));

  return [
    // 1. Pokémon Showdown Gen 5 / Dex animated GIF
    `https://play.pokemonshowdown.com/sprites/gen5/${id}.png`,
    `https://play.pokemonshowdown.com/sprites/ani/${id}.gif`,
    // 2. Showdown DEX / model render
    `https://play.pokemonshowdown.com/sprites/dex/${id}.png`,
    // 3. Fallback to base form if custom mega sprite isn't on gen5
    `https://play.pokemonshowdown.com/sprites/gen5/${baseId}.png`,
    // 4. PokeAPI raw GitHub CDN
    `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${id}.png`
  ];
}
