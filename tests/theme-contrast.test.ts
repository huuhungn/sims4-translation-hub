import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync('app/globals.css', 'utf8');
const darkAt = css.indexOf('\n.dark {');

function token(name: string, dark = false) {
  const match = (dark ? css.slice(darkAt) : css.slice(0, darkAt)).match(new RegExp(`--${name}: (\\d+) (\\d+) (\\d+);`));
  assert.ok(match, `--${name} is defined`);
  return match.slice(1, 4).map(Number);
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: number[], b: number[]) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

test('text on every step of the activity scale reaches the WCAG AA ratio in both themes', () => {
  for (const dark of [false, true]) {
    for (const step of [0, 1, 2, 3, 4]) {
      assert.ok(contrast(token(`heat-${step}`, dark), token(`heat-${step}-ink`, dark)) >= 4.5, `step ${step}, dark ${dark}`);
    }
  }
});

test('primary buttons and primary text reach the WCAG AA ratio in both themes', () => {
  assert.ok(contrast(token('primary-foreground'), token('primary')) >= 4.5);
  assert.ok(contrast(token('primary'), token('card')) >= 4.5);
  // Dark theme: text-primary reads --ring instead of --primary.
  assert.match(css, /\.dark \.text-primary \{\s*color: rgb\(var\(--ring\)\);/);
  assert.ok(contrast(token('ring', true), token('card', true)) >= 4.5);
});
