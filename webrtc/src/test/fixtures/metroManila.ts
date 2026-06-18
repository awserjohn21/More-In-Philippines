import * as ngeohash from 'ngeohash';

export interface FixtureLawyer {
  id: string;
  npub: string;
  pubkey: string; // matches nip19.decode(npub).data in mock: 'npub1manila' → 'pk_manila'
  name: string;
  municipality: string;
  lat: number;
  lon: number;
  geohash: string; // ngeohash.encode(lat, lon, 8) — precision 8 ≈ 38m × 19m cell
}

const RAW: Omit<FixtureLawyer, 'geohash'>[] = [
  { id: '1',  npub: 'npub1manila',      pubkey: 'pk_manila',      name: 'Atty. Reyes',     municipality: 'City of Manila', lat: 14.5995, lon: 120.9842 },
  { id: '2',  npub: 'npub1qc',          pubkey: 'pk_qc',          name: 'Atty. Santos',    municipality: 'Quezon City',    lat: 14.6760, lon: 121.0437 },
  { id: '3',  npub: 'npub1makati',      pubkey: 'pk_makati',      name: 'Atty. Cruz',      municipality: 'Makati',         lat: 14.5547, lon: 121.0244 },
  { id: '4',  npub: 'npub1pasig',       pubkey: 'pk_pasig',       name: 'Atty. Lim',       municipality: 'Pasig',          lat: 14.5764, lon: 121.0854 },
  { id: '5',  npub: 'npub1taguig',      pubkey: 'pk_taguig',      name: 'Atty. Garcia',    municipality: 'Taguig',         lat: 14.5176, lon: 121.0509 },
  { id: '6',  npub: 'npub1mandaluyong', pubkey: 'pk_mandaluyong', name: 'Atty. Torres',    municipality: 'Mandaluyong',    lat: 14.5794, lon: 121.0359 },
  { id: '7',  npub: 'npub1sanjuan',     pubkey: 'pk_sanjuan',     name: 'Atty. Bautista',  municipality: 'San Juan',       lat: 14.6019, lon: 121.0355 },
  { id: '8',  npub: 'npub1marikina',    pubkey: 'pk_marikina',    name: 'Atty. Mendoza',   municipality: 'Marikina',       lat: 14.6507, lon: 121.1029 },
  { id: '9',  npub: 'npub1caloocan',    pubkey: 'pk_caloocan',    name: 'Atty. Flores',    municipality: 'Caloocan',       lat: 14.6490, lon: 120.9671 },
  { id: '10', npub: 'npub1malabon',     pubkey: 'pk_malabon',     name: 'Atty. Villanueva',municipality: 'Malabon',        lat: 14.6622, lon: 120.9569 },
  { id: '11', npub: 'npub1navotas',     pubkey: 'pk_navotas',     name: 'Atty. Aquino',    municipality: 'Navotas',        lat: 14.6651, lon: 120.9423 },
  { id: '12', npub: 'npub1valenzuela',  pubkey: 'pk_valenzuela',  name: 'Atty. Dela Cruz', municipality: 'Valenzuela',     lat: 14.7011, lon: 120.9830 },
  { id: '13', npub: 'npub1paranaque',   pubkey: 'pk_paranaque',   name: 'Atty. Ramos',     municipality: 'Parañaque',      lat: 14.4793, lon: 121.0198 },
  { id: '14', npub: 'npub1laspinas',    pubkey: 'pk_laspinas',    name: 'Atty. Gonzales',  municipality: 'Las Piñas',      lat: 14.4453, lon: 120.9930 },
  { id: '15', npub: 'npub1muntinlupa',  pubkey: 'pk_muntinlupa',  name: 'Atty. Navarro',   municipality: 'Muntinlupa',     lat: 14.4081, lon: 121.0415 },
  { id: '16', npub: 'npub1pasay',       pubkey: 'pk_pasay',       name: 'Atty. Fernandez', municipality: 'Pasay',          lat: 14.5378, lon: 121.0014 },
  { id: '17', npub: 'npub1pateros',     pubkey: 'pk_pateros',     name: 'Atty. Castillo',  municipality: 'Pateros',        lat: 14.5451, lon: 121.0686 },
];

export const METRO_MANILA_LAWYERS: FixtureLawyer[] = RAW.map(l => ({
  ...l,
  geohash: ngeohash.encode(l.lat, l.lon, 8),
}));

// Simulated client GPS anchor for tests: Rizal Park, Manila
export const CLIENT_MANILA = {
  lat: 14.5995,
  lon: 120.9842,
  geohash: ngeohash.encode(14.5995, 120.9842, 8),
};

// Pre-verified order: the 3 nearest cities to CLIENT_MANILA by geohash-decoded distance
// Manila: 0.0 km, San Juan: ~5.5 km, Caloocan: ~5.8 km
export const NEAREST_THREE_MUNICIPALITIES = ['City of Manila', 'San Juan', 'Caloocan'];
