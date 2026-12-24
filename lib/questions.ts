import { createHmac } from 'node:crypto';

/** The questions people can pick from (the list in app/gallery/SecurityFields.tsx uses these too). */
export const QUESTIONS = [
  'What was the name of your first school?',
  'What was your childhood nickname?',
  'What was the name of your first pet?',
  'What is the name of the street you grew up on?',
  'In which city did your parents meet?',
  'What was the make of your first phone?',
  'What is the first name of your oldest cousin?',
  'What was your favourite teacher’s surname?'
];

/** Three questions for a name without any: always the same three for the same name. */
export function decoyQuestions(username: string): string[] {
  const seed = createHmac('sha256', process.env.SESSION_SECRET || 'x').update(`questions:${username}`).digest();
  return QUESTIONS.map((text, i) => ({ text, i, rank: seed[i] }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .slice(0, 3)
    .map(x => x.text);
}
