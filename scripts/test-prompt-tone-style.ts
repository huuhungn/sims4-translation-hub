import assert from 'node:assert/strict';
import { applyPromptToneStyle, DEFAULT_FALLBACK_PROMPT, PROMPT_TONE_STYLES } from '../lib/prompt-defaults';

const header = `Tone style (${PROMPT_TONE_STYLES.balanced.label}):`;
const count = (text: string) => text.split(header).length - 1;

// Inserted once, before the source metadata block of the default prompt.
const once = applyPromptToneStyle(DEFAULT_FALLBACK_PROMPT, 'balanced');
assert.equal(count(once), 1);
assert.ok(once.indexOf(header) < once.indexOf('Source metadata:'));
assert.ok(once.includes('\n\n' + header + '\n- '), 'separated by one blank line');
assert.ok(once.includes('{englishText}') && once.includes('{glossaryText}'), 'placeholders kept');

// Idempotent: applying again leaves the prompt unchanged.
assert.equal(applyPromptToneStyle(once, 'balanced'), once);

// An older or edited tone section is replaced, not duplicated; other text is untouched.
const edited = once.replace(/- Neutral and friendly[^\n]*/, '- Old guidance line');
assert.equal(applyPromptToneStyle(edited, 'balanced'), once);

// User text with its own blank lines elsewhere is kept as is.
const custom = 'Translate it.\n\n\n\nKeep tags.\n\nEnglish source:\n{englishText}';
const styled = applyPromptToneStyle(custom, 'balanced');
assert.ok(styled.startsWith('Translate it.\n\n\n\nKeep tags.\n\n' + header));
assert.ok(styled.endsWith('\n\nEnglish source:\n{englishText}'));

// No anchor: appended at the end. Empty prompt: starts from the default prompt.
assert.ok(applyPromptToneStyle('Translate it.', 'balanced').startsWith('Translate it.\n\n' + header));
assert.equal(applyPromptToneStyle('  ', 'balanced'), once);

// A section at the very start is replaced without leaving leading blank lines.
const leading = applyPromptToneStyle(applyPromptToneStyle('Translate it.', 'balanced').split('\n\n').reverse().join('\n\n'), 'balanced');
assert.equal(count(leading), 1);
assert.ok(!leading.startsWith('\n'));

console.log('prompt tone style tests passed');
