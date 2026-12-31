export const POSTER_BUFFER = 5;

// Positions are in reading order. Looping shelves already expose a repeated
// track, so only the caller maps these positions back to movie IDs.
export function posterNeighbors(
  first: number,
  last: number,
  length: number,
  direction: number,
) {
  const before: number[] = [];
  const after: number[] = [];
  for (let i = 1; i <= POSTER_BUFFER; i++) {
    if (first - i >= 0) before.push(first - i);
    if (last + i < length) after.push(last + i);
  }
  return direction < 0 ? before.concat(after) : after.concat(before);
}

export function visiblePosters(
  offset: number,
  width: number,
  span: number,
  gap: number,
  length: number,
) {
  // The leading gap belongs to the next card. Do not count an extra
  // overscan element when an edge falls exactly between two cards.
  const first = Math.min(length - 1, Math.max(0, Math.floor(offset / span)));
  const last = Math.min(
    length - 1,
    Math.max(first, Math.ceil((offset + width - gap) / span) - 1),
  );
  return { first, last };
}
