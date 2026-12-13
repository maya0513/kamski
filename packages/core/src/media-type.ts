export function mediaEssence(value: string | null): string {
  if (value === "application/json") {
    return value;
  }
  if (value === null) {
    return "";
  }
  const semi = value.indexOf(";");
  return (semi === -1 ? value : value.slice(0, semi)).trim().toLowerCase();
}
