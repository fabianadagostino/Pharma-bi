/** Limites aproximados do território brasileiro (WGS84). */
export const BRAZIL_BOUNDS = {
  latMin: -33.75,
  latMax: 5.27,
  lngMin: -73.99,
  lngMax: -28.84,
} as const;

export function isInBrazil(lat: number, lng: number): boolean {
  return (
    lat >= BRAZIL_BOUNDS.latMin
    && lat <= BRAZIL_BOUNDS.latMax
    && lng >= BRAZIL_BOUNDS.lngMin
    && lng <= BRAZIL_BOUNDS.lngMax
  );
}

/** Corrige lat/lng invertidos; rejeita fora do Brasil. */
export function normalizePharmacyCoords(
  lat: number,
  lng: number,
): { lat: number; lng: number; swapped: boolean } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (isInBrazil(lat, lng)) return { lat, lng, swapped: false };
  if (isInBrazil(lng, lat)) return { lat: lng, lng: lat, swapped: true };
  return null;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2
    + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Distância máxima razoável entre farmácia e centroide do município cadastrado. */
export const MAX_PHARMACY_KM_FROM_MUNICIPALITY = 45;