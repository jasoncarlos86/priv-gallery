'use client';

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
export const CUSTOM = '__custom';

export type QAState = { choice: string; custom: string; answer: string }[];

export const emptyQA = (): QAState => [0, 1, 2].map(i => ({ choice: QUESTIONS[i], custom: '', answer: '' }));

export const qaItems = (s: QAState) =>
  s.map(x => ({ question: (x.choice === CUSTOM ? x.custom : x.choice).trim(), answer: x.answer }));

const norm = (a: string) => a.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

/** The same checks the server makes, so mistakes show up before saving. */
export function qaProblem(s: QAState): string | null {
  const items = qaItems(s);
  const qs = new Set<string>();
  for (const it of items) {
    if (it.question.length < 5) return 'Write your own question (at least 5 characters)';
    if (qs.has(it.question.toLowerCase())) return 'Choose three different questions';
    qs.add(it.question.toLowerCase());
    if (norm(it.answer).length < 2) return 'Answer all three questions';
  }
  return null;
}

/** Three question pickers (or your own question) with an answer each. */
export function SecurityFields({ value, onChange, disabled }: {
  value: QAState;
  onChange: (v: QAState) => void;
  disabled?: boolean;
}) {
  const set = (i: number, patch: Partial<QAState[number]>) =>
    onChange(value.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {value.map((x, i) => {
        const taken = new Set(value.filter((_, j) => j !== i).map(o => o.choice).filter(c => c !== CUSTOM));
        return (
          <div className="field" key={i} style={{ margin: 0 }}>
            <label>Question {i + 1}</label>
            <select value={x.choice} disabled={disabled} onChange={e => set(i, { choice: e.target.value })}>
              {QUESTIONS.map(qn => <option key={qn} value={qn} disabled={taken.has(qn)}>{qn}</option>)}
              <option value={CUSTOM}>Write my own question…</option>
            </select>
            {x.choice === CUSTOM && (
              <input
                value={x.custom}
                disabled={disabled}
                maxLength={150}
                placeholder="Your own question — something only you know"
                onChange={e => set(i, { custom: e.target.value })}
                style={{ marginTop: 6 }}
              />
            )}
            <input
              value={x.answer}
              disabled={disabled}
              maxLength={100}
              placeholder="Your answer"
              autoComplete="off"
              spellCheck={false}
              onChange={e => set(i, { answer: e.target.value })}
              style={{ marginTop: 6 }}
            />
          </div>
        );
      })}
      <span className="muted" style={{ fontSize: 12 }}>
        Capital letters, extra spaces and punctuation don’t matter. Pick answers other people can’t guess —
        writing your own question is the safest.
      </span>
    </div>
  );
}