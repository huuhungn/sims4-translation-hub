// Strict flag parsing shared by the ops scripts (ops F1): `--name value` and `--name=value` are both read, and an
// unknown flag, a value flag without its value (`--name=` too), a switch with a value or a stray argument ends
// the run with exit code 2 before the script does anything. A flag given twice keeps its last value.
import { parseArgs } from 'node:util';

export type Flags<Name extends string> = ReadonlyMap<Name, string | true>;

export function parseFlags<Value extends string, Switch extends string = never>(
  argv: readonly string[],
  valueFlags: readonly Value[],
  switches: readonly Switch[] = [],
): Flags<Value | Switch> {
  const names = [...valueFlags, ...switches];
  try {
    const { values } = parseArgs({
      args: [...argv],
      strict: true,
      options: Object.fromEntries(
        names.map((name, index) => [name.slice(2), { type: index < valueFlags.length ? 'string' : 'boolean' }] as const),
      ),
    });
    const empty = Object.keys(values).find((name) => values[name] === '');
    if (empty) throw new Error(`Option '--${empty}' needs a value`);
    return new Map(Object.entries(values).map(([name, value]) => [`--${name}` as Value | Switch, value as string | true]));
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : error}\nFlags: ${names.join(', ') || 'none'}`);
    process.exit(2);
  }
}

export function readValue<Name extends string>(flags: Flags<Name>, name: NoInfer<Name>): string | null {
  const value = flags.get(name);
  return typeof value === 'string' ? value : null;
}

export function readNumber<Name extends string>(flags: Flags<Name>, name: NoInfer<Name>): number | null {
  const raw = readValue(flags, name);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.floor(parsed) : null;
}

export function readIds<Name extends string>(flags: Flags<Name>, name: NoInfer<Name>): number[] {
  const raw = readValue(flags, name);
  if (!raw) return [];
  return raw
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
}
