/**
 * The game prints a Sim's stored pronouns ("she|her|her|hers|herself|", carried by many premade Sims in every save)
 * wherever a string has a {N.SimPronoun...} token or a gender branch equal to an entry of its pronoun dictionary
 * ({M0.he}{F0.she}{N0.they}). In the Vietnamese package those Sims therefore show English words inside Vietnamese
 * sentences. Both doors are closed at export time; the hub keeps the source's tokens:
 *  - tokens become plain M/F branches (the reflexive has no gender in Vietnamese);
 *  - dictionary entries get no-break spaces, so they look the same but no longer equal any branch.
 * Trade-off: pronouns a player types in Create-a-Sim no longer reach sentences.
 */
const PRONOUN_TOKEN = /\{(\d+)\.SimPronoun(Subjective|Objective|PossessiveDependent|PossessiveIndependent|Reflexive)(\|xxUpper)?\}/gi;
const DICTIONARY_ENTRY = /^\{M0\.[^{}]*\}\{F0\.[^{}]*\}\{N0\.[^{}]*\}$/;

export function writePronounsAsBranches(text: string): string {
  if (DICTIONARY_ENTRY.test(text.trim())) return text.replace(/ /g, '\u00a0');
  // Tokens alone, like "{0.SimPronounSubjective}/{0.SimPronounObjective}", are labels that show the stored pronouns.
  if (!/\p{L}/u.test(text.replace(/\{\d+\.[^{}]*\}|\\n/g, ''))) return text;
  return text.replace(PRONOUN_TOKEN, (_token, slot: string, form: string, upper?: string) => {
    if (form.toLowerCase() === 'reflexive') return upper ? 'Bản thân' : 'bản thân';
    return upper ? `{M${slot}.Cậu ấy}{F${slot}.Cô ấy}` : `{M${slot}.cậu ấy}{F${slot}.cô ấy}`;
  });
}
