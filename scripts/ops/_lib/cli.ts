// Flag readers shared by the ops scripts (ops F1). They keep the lenient parsing the per-script copies had: only the
// `--name value` form is read, and a flag no script asks for is ignored. W6-05c makes the parsing strict.

export function readValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? null : null;
}

export function readNumber(args: string[], name: string): number | null {
  const raw = readValue(args, name);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.floor(parsed) : null;
}

export function readIds(args: string[], name: string): number[] {
  const raw = readValue(args, name);
  if (!raw) return [];
  return raw
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
}
