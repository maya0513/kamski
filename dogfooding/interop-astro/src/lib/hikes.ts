export type Difficulty = "easy" | "moderate" | "steep";

export interface Hike {
  difficulty: Difficulty;
  km: number;
  name: string;
  slug: string;
}

export interface AppCtx {
  apiKey: string;
  hikes: Hike[];
}

export const seedHikes: Hike[] = [
  { difficulty: "easy", km: 4, name: "Riverbank Loop", slug: "riverbank-loop" },
  { difficulty: "moderate", km: 9, name: "Pine Ridge Traverse", slug: "pine-ridge" },
  { difficulty: "steep", km: 14, name: "Summit Spur", slug: "summit-spur" },
];

export function createCtx(apiKey: string): AppCtx {
  return { apiKey, hikes: seedHikes.map((hike) => ({ ...hike })) };
}

export interface HikeFilter {
  difficulty?: Difficulty;
  minKm?: number;
}

export function filterHikes(hikes: Hike[], filter: HikeFilter): Hike[] {
  return hikes.filter((hike) => {
    if (filter.difficulty !== undefined && hike.difficulty !== filter.difficulty) {
      return false;
    }
    if (filter.minKm !== undefined && hike.km < filter.minKm) {
      return false;
    }
    return true;
  });
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "");
}
