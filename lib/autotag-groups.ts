/* Label groups for the auto-tagger. Plain code — safe in the browser and on the server. */

export type Label = { tag: string; prompts: string[]; none: boolean };
export type Group = { name: string; threshold: number | null; labels: Label[] };
export type GroupScore = {
  group: string;
  ranked: { tag: string; p: number; none: boolean }[];
  chosen: { tag: string; p: number } | null;
};

/** The best label must beat the runner-up by this much — no coin-flip tags. */
export const MARGIN = 0.15;

export const DEFAULT_GROUPS = `# One group per line:   group name: label, label, ...
# Each picture gets the best label of each group — only when the model is clearly sure.
#   tag=description               describe a label in words (works much better than one word)
#   tag=description | another     several descriptions are averaged (better still)
#   ~other=...                    a "none of these" choice: wins when nothing fits, never added as a tag
#   group@75%: ...                this group needs 75% instead of the slider's value
setting: indoor=a photo taken indoors | a room interior, outdoor=a photo taken outdoors | a street or a garden in daylight, studio=a studio photo with a plain background
framing: close-up=a close-up portrait of a face, half-body=a photo of a person from the waist up, full-body=a full-length photo of a person from head to toe
colour: black=a person wearing black clothes, white=a person wearing white clothes, red=a person wearing red clothes, blue=a person wearing blue clothes, green=a person wearing green clothes, pink=a person wearing pink clothes, beige=a person wearing beige clothes, gold=a person wearing gold clothes, ~mixed=a person wearing multicoloured patterned clothes
outfit@75%: abaya=a woman wearing a long loose abaya robe that covers the whole body | a black abaya, saree=a woman wearing a saree with fabric draped over one shoulder and a bare midriff | an indian sari, shalwar-kameez=a woman wearing a long tunic over loose trousers with a dupatta scarf | a pakistani shalwar kameez, dress=a woman wearing a western dress | an evening gown, jeans=a woman wearing jeans and a top, ~other=a person wearing other clothes | a photo where the clothes are not visible`;

function cleanTag(s: string): string {
  return s.toLowerCase().trim().replace(/^#+/, '').replace(/[^a-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 30);
}

function parseThreshold(s: string | undefined): number | null {
  if (!s) return null;
  const n = parseFloat(s.replace('%', ''));
  if (!Number.isFinite(n)) return null;
  const v = n > 1 ? n / 100 : n;
  return v >= 0.2 && v <= 0.99 ? v : null;
}

/** Groups with at least two labels (one of them a real tag); lines starting with # are notes. */
export function parseGroups(text: string): Group[] {
  return text
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'))
    .map(line => {
      const cut = line.indexOf(':');
      const head = cut > 0 ? line.slice(0, cut).trim() : 'group';
      const [name, th] = head.split('@');
      const rest = cut > 0 ? line.slice(cut + 1) : line;
      const labels = rest
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
        .map(item => {
          const eq = item.indexOf('=');
          const raw = (eq > 0 ? item.slice(0, eq) : item).trim();
          const none = raw.startsWith('~');
          const word = raw.replace(/^~/, '');
          const prompts = (eq > 0 ? item.slice(eq + 1) : `a photo of ${word}`)
            .split('|')
            .map(p => p.trim())
            .filter(Boolean);
          return { tag: cleanTag(word) || 'other', prompts, none };
        })
        .filter(l => l.prompts.length);
      return { name: name.trim() || 'group', threshold: parseThreshold(th), labels };
    })
    .filter(g => g.labels.length >= 2 && g.labels.some(l => !l.none));
}

/** Every description that needs to be read once. */
export function allPrompts(groups: Group[]): string[] {
  return [...new Set(groups.flatMap(g => g.labels.flatMap(l => l.prompts)))];
}

/** One direction per label: the average of its descriptions, scaled to length 1. */
export function labelVectors(groups: Group[], byPrompt: Map<string, Float32Array>): Map<Label, Float32Array> {
  const out = new Map<Label, Float32Array>();
  for (const g of groups) {
    for (const l of g.labels) {
      const vs = l.prompts.map(p => byPrompt.get(p)).filter((v): v is Float32Array => !!v);
      if (!vs.length) continue;
      const sum = new Float32Array(vs[0].length);
      for (const v of vs) for (let i = 0; i < v.length; i++) sum[i] += v[i];
      let len = 0;
      for (let i = 0; i < sum.length; i++) len += sum[i] * sum[i];
      len = Math.sqrt(len) || 1;
      for (let i = 0; i < sum.length; i++) sum[i] /= len;
      out.set(l, sum);
    }
  }
  return out;
}

/** Each group's labels ranked by share, and the one that would be added (if any). */
export function scoreGroups(
  image: Float32Array,
  groups: Group[],
  vecs: Map<Label, Float32Array>,
  threshold: number
): GroupScore[] {
  return groups.map(g => {
    const logits = g.labels.map(l => {
      const t = vecs.get(l);
      if (!t) return -Infinity;
      let dot = 0;
      for (let i = 0; i < t.length; i++) dot += image[i] * t[i];
      return dot * 100; // CLIP's usual temperature
    });
    const max = Math.max(...logits);
    const exps = logits.map(x => Math.exp(x - max));
    const sum = exps.reduce((a, b) => a + b, 0) || 1;
    const ranked = g.labels
      .map((l, i) => ({ tag: l.tag, p: exps[i] / sum, none: l.none }))
      .sort((a, b) => b.p - a.p);

    const need = g.threshold ?? threshold;
    const top = ranked[0];
    const second = ranked[1]?.p ?? 0;
    const chosen = top && !top.none && top.p >= need && top.p - second >= MARGIN
      ? { tag: top.tag, p: Math.round(top.p * 1000) / 1000 }
      : null;
    return { group: g.name, ranked, chosen };
  });
}

/** Just the tags to add. */
export function pickTags(
  image: Float32Array,
  groups: Group[],
  vecs: Map<Label, Float32Array>,
  threshold: number
): { name: string; score: number }[] {
  return scoreGroups(image, groups, vecs, threshold)
    .filter(s => s.chosen)
    .map(s => ({ name: s.chosen!.tag, score: s.chosen!.p }));
}