/**
 * Whether a position is in the Philippines, worked out on the device so coordinates never leave
 * it. A Pro Bono request needs a Certificate of Indigency (a Philippine barangay document) only
 * there, and the reviewing lawyer sees only the in/outside answer.
 *
 * Boxes around the island groups rather than a map outline: a few lines anyone can check, with a
 * margin offshore. The edges are drawn to keep Sabah (below Palawan and west of Sulu) and Taiwan
 * (above Batanes) out; the tests pin both sides of each.
 */
const BOXES: ReadonlyArray<{ south: number; north: number; west: number; east: number }> = [
  { south: 12.0, north: 21.2, west: 119.4, east: 124.6 }, // Luzon, Mindoro, Bicol, Batanes
  { south: 9.0, north: 12.7, west: 120.8, east: 126.2 }, // Visayas, Cuyo
  { south: 5.3, north: 10.0, west: 121.8, east: 126.7 }, // Mindanao
  { south: 7.6, north: 12.5, west: 116.9, east: 120.6 }, // Palawan, Calamian
  { south: 4.5, north: 7.0, west: 119.2, east: 122.2 }, // Sulu, Tawi-Tawi
];

export function isInPhilippines(lat: number, lon: number): boolean {
  return BOXES.some((b) => lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east);
}
