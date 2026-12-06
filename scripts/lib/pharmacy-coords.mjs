/** Espelho de shared/pharmacyCoords.ts para scripts Node (.mjs). */
export const BRAZIL_BOUNDS = {
  latMin: -33.75,
  latMax: 5.27,
  lngMin: -73.99,
  lngMax: -28.84,
};

export function isInBrazil(lat, lng) {
  return (
    lat >= BRAZIL_BOUNDS.latMin
    && lat <= BRAZIL_BOUNDS.latMax
    && lng >= BRAZIL_BOUNDS.lngMin
    && lng <= BRAZIL_BOUNDS.lngMax
  );
}

export function normalizePharmacyCoords(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (isInBrazil(lat, lng)) return { lat, lng, swapped: false };
  if (isInBrazil(lng, lat)) return { lat: lng, lng: lat, swapped: true };
  return null;
}