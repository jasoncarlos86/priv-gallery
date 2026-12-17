/* Label groups for the auto-tagger. Plain code — safe in the browser and on the server. */

export type Label = { tag: string; prompt: string };
export type Group = { name: string; labels: Label[] };

export const DEFAULT_GROUPS = `# One group per line:   group name: label, label, ...
# Each picture gets the best label of each group — only if the model is sure enough.
# Write  tag=description  to describe a label in more words (works better).
setting: indoor=a photo taken indoors, outdoor=a photo taken outdoors, studio=a studio photo with a plain background
framing: close-up=a close-up portrait of a face, half-body=a half-body photo of a person, full-body=a full-body photo of a person
colour: black=a person wearing black clothes, white=a person wearing white clothes, red=a person wearing red clothes, blue=a person wearing blue clothes, green=a person wearing green clothes, pink=a person wearing pink clothes, beige=a person wearing beige clothes, gold=a person wearing gold clothes
outfit: abaya=a person wearing an abaya, dress=a person wearing a dress, saree=a person wearing a saree, shalwar-kameez=a person wearing a shalwar kameez, jeans=a person wearing jeans`;

function cleanTag(s: string): string {
  return s.toLowerCase().trim().replace(/^#+/, '').replace(/[^a-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 30);
}

/** Groups with at least two labels; lines starting with # are notes. */
export function parseGroups(text: string): Group[] {
  return text
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'))
    .map(line => {
      const cut = line.indexOf(':');
      const name = cut > 0 ? line.slice(0, cut).trim() : 'group';
      const rest = cut > 0 ? line.slice(cut + 1) : line;
      const labels = rest
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
        .map(item => {
          const eq = item.indexOf('=');
          const raw = eq > 0 ? item.slice(0, eq).trim() : item;
          const prompt = eq > 0 ? item.slice(eq + 1).trim() : `a photo of ${item}`;
          return { tag: cleanTag(raw), prompt };
        })
        .filter(l => l.tag && l.prompt);
      return { name, labels };
    })
    .filter(g => g.labels.length >= 2);
}

/** Per group: the best label, if its share is at least `threshold`. */
export function pickTags(
  image: Float32Array,
  groups: Group[],
  textByPrompt: Map<string, Float32Array>,
  threshold: number
): { name: string; score: number }[] {
  const out: { name: string; score: number }[] = [];
  for (const g of groups) {
    const logits = g.labels.map(l => {
      const t = textByPrompt.get(l.prompt);
      if (!t) return -Infinity;
      let dot = 0;
      for (let i = 0; i < t.length; i++) dot += image[i] * t[i];
      return dot * 100; // CLIP's usual temperature
    });
    const max = Math.max(...logits);
    const exps = logits.map(x => Math.exp(x - max));
    const sum = exps.reduce((a, b) => a + b, 0);
    let best = 0;
    for (let i = 1; i < exps.length; i++) if (exps[i] > exps[best]) best = i;
    const p = sum > 0 ? exps[best] / sum : 0;
    if (p >= threshold) out.push({ name: g.labels[best].tag, score: Math.round(p * 1000) / 1000 });
  }
  return out;
}