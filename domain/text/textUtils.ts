/**
 * Utility functions for handling specific Character Entities in Sims 4 STBL XML files.
 *
 * The Sims 4 XML expects encoded entities for `<` (`&lt;`), `>` (`&gt;`), `"` (`&quot;`), and `&` (`&amp;`).
 * However, the game does NOT encode the single quote (`'`), it leaves it raw inside the `TextString="..."` attribute.
 */

/**
 * Decodes any HTML/XML entities into raw text.
 * Prevents "Double Encoding" bugs by ensuring text is always normalized when reading from XML.
 * Handles &lt;, &gt;, &quot;, &amp;, &apos;
 *
 * @example
 * // Expect: decodeSimsText("&lt;b&gt;Hello&lt;/b&gt;") === "<b>Hello</b>"
 * // Expect: decodeSimsText("&quot;Sims 4&quot;") === '"Sims 4"'
 * // Expect: decodeSimsText("&amp;lt;") === "&lt;" // Resolves double encoding incrementally
 * // Expect: decodeSimsText("Don&apos;t panic") === "Don't panic"
 */
export function decodeSimsText(text: string): string {
  if (!text) return '';
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'") // Handle apos just in case a user or another tool added it
    .replace(/&amp;/g, '&'); // Must be done last to avoid decoding something that was meant to be an entity
}

/**
 * Encodes raw text into the exact format expected by The Sims 4 and Deaderpool's STBL Editor.
 *
 * Rules:
 * - `&` -> `&amp;` (Done first to avoid double encoding other entities)
 * - `<` -> `&lt;`
 * - `>` -> `&gt;`
 * - `"` -> `&quot;`
 * - `'` -> `'` (CRITICAL: Single quotes are left raw)
 *
 * @example
 * // Expect: encodeSimsText("<b>Hello</b>") === "&lt;b&gt;Hello&lt;/b&gt;"
 * // Expect: encodeSimsText('"Sims 4"') === "&quot;Sims 4&quot;"
 * // Expect: encodeSimsText("Don't panic") === "Don't panic" // Single quotes left raw
 * // Expect: encodeSimsText("A & B") === "A &amp; B"
 */
export function encodeSimsText(text: string): string {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
    // Single quote remains untouched
}
