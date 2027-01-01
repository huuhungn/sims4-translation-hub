/** {M0.text}{F0.text}: the game shows the M text for a male Sim in that slot and the F text for a female one. A text may hold a token. */
const GENDER_BRANCH = /\{([MF])\d*\.((?:[^{}]|\{[^{}]*\})*)\}/gi;

/** The text with only the branches of one gender. */
export function textForGender(text: string, gender: 'M' | 'F'): string {
  return text.replace(GENDER_BRANCH, (_, branch: string, words: string) => (branch.toUpperCase() === gender ? words : ''));
}

/** The text as the game shows it when every Sim in it is male, and when every Sim is female; null without a branch. */
export function previewGenders(text: string): { male: string; female: string } | null {
  const male = textForGender(text, 'M');
  return male === text ? null : { male, female: textForGender(text, 'F') };
}
