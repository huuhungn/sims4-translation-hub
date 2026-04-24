export const MIN_VECTOR_SIMILARITY = 0.75;
export const MAX_VECTOR_DISTANCE = 0.25;

export function isRelevantVectorDistance(distance: number | null | undefined): boolean {
  if (typeof distance !== 'number' || !Number.isFinite(distance)) {
    return false;
  }

  return distance <= MAX_VECTOR_DISTANCE;
}

export function toSimilarityScore(distance: number | null | undefined): number {
  if (typeof distance !== 'number' || !Number.isFinite(distance)) {
    return 0;
  }

  return 1 - distance;
}
