// What an address's ban history says about it: how often it comes back
export type BanTime = { bannedAt: string; jail: string };

const DAY_MS = 86_400_000;
// Three bans, or one by the recidive jail: it keeps coming back
const REPEAT_BANS = 3;

export function repeatOffence(bans: BanTime[]) {
  const times = bans.map((b) => new Date(b.bannedAt).getTime()).sort((a, b) => a - b);
  const first = times[0] ?? 0;
  const last = times.at(-1) ?? 0;
  const spanDays = (last - first) / DAY_MS;
  return {
    repeat: bans.length >= REPEAT_BANS || bans.some((b) => b.jail === 'recidive'),
    // Average days between two bans, one decimal; null for a single ban
    everyDays: times.length > 1 ? Math.round((spanDays / (times.length - 1)) * 10) / 10 : null,
    first,
    last,
  };
}

// Where a ban sits on a strip from the first to the last one, 0 to 1 (a single ban in the middle)
export const stripPosition = (time: number, first: number, last: number) =>
  last > first ? (time - first) / (last - first) : 0.5;
