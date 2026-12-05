import { z } from 'zod';

// From the local GeoIP databases. null: no database loaded, or the address is not in it (private range).
export const ipGeo = z
  .object({
    // ISO 3166-1 alpha-2
    country: z.string().nullable(),
    asn: z.number().nullable(),
    org: z.string().nullable(),
    // Only with the optional city database: where the address is placed, rounded to about 1 km
    city: z.string().nullable().optional(),
    lat: z.number().nullable().optional(),
    lon: z.number().nullable().optional(),
  })
  .nullable();
export type IpGeo = z.infer<typeof ipGeo>;

// city: optional, only when an admin downloads it (or drops a GeoLite2-City file)
export const geoDbKind = z.enum(['country', 'asn', 'city']);

export const geoDbStatus = z.object({
  kind: geoDbKind,
  loaded: z.boolean(),
  // From the file itself, e.g. DBIP-Country-Lite or GeoLite2-Country
  type: z.string().nullable(),
  builtAt: z.string().nullable(),
  // The file is there but could not be read
  error: z.string().nullable(),
});
export type GeoDbStatus = z.infer<typeof geoDbStatus>;

export const countryCount = z.object({ country: z.string(), bans: z.number(), ips: z.number() });

// Bans per place on the map, from the city database (empty without it)
export const placeCount = z.object({
  lat: z.number(),
  lon: z.number(),
  city: z.string().nullable(),
  country: z.string().nullable(),
  bans: z.number(),
  ips: z.number(),
});
export type PlaceCount = z.infer<typeof placeCount>;
export type CountryCount = z.infer<typeof countryCount>;

// Network operator (ASN name), from the same local database
export const orgCount = z.object({ org: z.string(), bans: z.number(), ips: z.number() });
export type OrgCount = z.infer<typeof orgCount>;
