/*
 * Runs a CLIP image model in the browser (admin pages only — see next.config.mjs).
 * Nothing leaves the device: the model is downloaded once and cached by the browser.
 */

type Tensor = { data: Float32Array; dims: number[] };
type Callable<I, O> = (input: I, opts?: object) => O;
type TF = {
  env: { allowLocalModels: boolean };
  AutoTokenizer: { from_pretrained(id: string, o?: object): Promise<Callable<string[], object>> };
  AutoProcessor: { from_pretrained(id: string, o?: object): Promise<Callable<unknown, Promise<object>>> };
  CLIPTextModelWithProjection: { from_pretrained(id: string, o?: object): Promise<Callable<object, Promise<{ text_embeds: Tensor }>>> };
  CLIPVisionModelWithProjection: { from_pretrained(id: string, o?: object): Promise<Callable<object, Promise<{ image_embeds: Tensor }>>> };
  RawImage: { read(src: string): Promise<unknown> };
};

// One fixed version and its exact file — no surprises when a new version comes out.
// Typed as plain string so TypeScript doesn't try to resolve the URL as a package.
const ENGINE_VERSION = '3.7.6';
const ENGINE: string = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${ENGINE_VERSION}/dist/transformers.min.js`;

export const MODELS: { id: string; label: string }[] = [
  { id: 'Xenova/clip-vit-base-patch32', label: 'Fast (B/32) · ~150 MB' },
  { id: 'Xenova/clip-vit-base-patch16', label: 'More accurate (B/16) · ~150 MB, about 2× slower' }
];
export const DEFAULT_MODEL = MODELS[0].id;

export type Clip = {
  texts(prompts: string[]): Promise<Float32Array[]>;
  image(url: string): Promise<Float32Array>;
};

/** Rows of a [n, d] tensor, each scaled to length 1. */
function rows(t: Tensor): Float32Array[] {
  const [n, d] = t.dims;
  const out: Float32Array[] = [];
  for (let r = 0; r < n; r++) {
    const v = t.data.slice(r * d, (r + 1) * d);
    let len = 0;
    for (let i = 0; i < d; i++) len += v[i] * v[i];
    len = Math.sqrt(len) || 1;
    for (let i = 0; i < d; i++) v[i] /= len;
    out.push(v);
  }
  return out;
}

/**
 * Load the engine. A browser remembers a failed import of a URL until the page reloads,
 * so a retry uses a slightly different address.
 */
async function importEngine(): Promise<TF> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const url: string = attempt === 0 ? ENGINE : `${ENGINE}?retry=${Date.now()}`;
    try {
      return (await import(/* webpackIgnore: true */ url)) as TF;
    } catch (e) {
      last = e;
      await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
    }
  }
  throw new Error(
    `Could not load the model engine from jsDelivr (${(last as Error)?.message || 'network error'}). ` +
    'Check your connection, then reload this page with Cmd/Ctrl + Shift + R.'
  );
}

let tfOnce: Promise<TF> | null = null;
const loaded = new Map<string, Promise<Clip>>();

export function loadClip(model: string, onProgress?: (msg: string) => void): Promise<Clip> {
  const hit = loaded.get(model);
  if (hit) return hit;

  const p = (async () => {
    onProgress?.('Loading the model engine…');
    if (!tfOnce) tfOnce = importEngine();
    const tf = await tfOnce;
    tf.env.allowLocalModels = false;

    const files = new Map<string, number>();
    const progress_callback = (e: { status?: string; file?: string; progress?: number }) => {
      if (e.status === 'progress' && e.file && typeof e.progress === 'number') {
        files.set(e.file, e.progress);
        const avg = [...files.values()].reduce((a, b) => a + b, 0) / files.size;
        onProgress?.(`Downloading the model… ${Math.round(avg)}% (only the first time)`);
      }
    };
    const o = { progress_callback };

    const [tok, proc, textModel, visionModel] = await Promise.all([
      tf.AutoTokenizer.from_pretrained(model, o),
      tf.AutoProcessor.from_pretrained(model, o),
      tf.CLIPTextModelWithProjection.from_pretrained(model, o),
      tf.CLIPVisionModelWithProjection.from_pretrained(model, o)
    ]);
    onProgress?.('Model ready');

    return {
      async texts(prompts: string[]) {
        const out: Float32Array[] = [];
        // in small batches, so a long label list doesn't run out of memory
        for (let i = 0; i < prompts.length; i += 16) {
          const inputs = tok(prompts.slice(i, i + 16), { padding: true, truncation: true });
          const { text_embeds } = await textModel(inputs);
          out.push(...rows(text_embeds));
        }
        return out;
      },
      async image(url: string) {
        const img = await tf.RawImage.read(url);
        const inputs = await proc(img);
        const { image_embeds } = await visionModel(inputs);
        return rows(image_embeds)[0];
      }
    };
  })().catch(e => { loaded.delete(model); tfOnce = null; throw e; });

  loaded.set(model, p);
  return p;
}