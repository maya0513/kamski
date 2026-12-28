export function mediaEssence(value: string | null): string {
  if (value === null) {
    return "";
  }
  const semicolon = value.indexOf(";");
  const essence = semicolon === -1 ? value : value.slice(0, semicolon);
  return essence.trim().toLowerCase();
}
