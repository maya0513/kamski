export type PriceBand = "under-5000" | "5000-9999" | "10000-19999" | "20000-plus";

export const PRICE_BANDS: { value: PriceBand; label: string }[] = [
  { label: "Under ¥5,000", value: "under-5000" },
  { label: "¥5,000 to ¥9,999", value: "5000-9999" },
  { label: "¥10,000 to ¥19,999", value: "10000-19999" },
  { label: "¥20,000 and over", value: "20000-plus" },
];
