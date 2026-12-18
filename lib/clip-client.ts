/*
 * Runs a CLIP model in the browser. Nothing leaves the device:
 * the model is downloaded once and cached by the browser.
 * Admin pages use the full model (pictures + words); the gallery only needs the words half.
 */

type Tensor = { data: Float32Array; dims: number[] };
type Callable<I, O> = (input: I, opts?: object) => O;
type TF = {
  env: { allowLocalModels: boolean };
  AutoTokenizer: { from_pretrained(id: string, o?: object): Promise<Callable<string[], object>> };
  AutoProcessor: { from_pretrained(id: string, o?: object): Promise<Callable<unknown, Promise<object>>> };
  CLIPTextModelWithProjection: { from_pretrained(id: string, o?: object): Promise<Callable<object, Promise<{ text_embeds: Tensor }>>> };
  CLIPVisionModelWithProjection: { from_pretrained(id: string, o?: object): Promise<Callable<object, Promise<{ image_embeds: Tensor }>>> };
  RawImage: { read(src: string): Promise<unknown>; fromBlob(b: Blob): Promise<unknown> };
};

// One fixed version and its exact file. Keep in step with ENGINE in next.config.mjs.
// Typed as plain string so TypeScript doesn't try to resolve the URL as a package.
const ENGINE_VERSION = '3.7.6';
const ENGINE: string = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${ENGINE_VERSION}/dist/transformers.min.js`;

export const MODELS: { id: string; label: string }[] = [
  { id: 'Xenova/clip-vit-base-patch32', label: 'Fast (B/32) · ~150 MB' },
  { id: 'Xenova/clip-vit-base-patch16', label: 'More accurate (B/16) · ~150 MB, about 2× slower' }
];
export const DEFAULT_MODEL = MODELS[0].id;

export type ClipText = { texts(prompts: string[]): Promise<Float32Array[]> };
export type Clip = ClipText & {
  image(url: string): Promise<Float32Array>;
  /** A picture straight from a file on this device — nothing is downloaded. */
  imageBlob(blob: Blob): Promise<Float32Array>;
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

/** A browser remembers a failed import of a URL until reload, so retries use a slightly different address. */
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
    `Could not load the model engine (${(last as Error)?.message || 'network error'}). ` +
    'Check your connection, then reload the page with Cmd/Ctrl + Shift + R.'
  );
}

let tfOnce: Promise<TF> | null = null;
async function engine(): Promise<TF> {
  if (!tfOnce) tfOnce = importEngine().catch(e => { tfOnce = null; throw e; });
  const tf = await tfOnce;
  tf.env.allowLocalModels = false;
  return tf;
}

function progressReporter(onProgress?: (msg: string) => void) {
  const files = new Map<string, number>();
  return (e: { status?: string; file?: string; progress?: number }) => {
    if (e.status === 'progress' && e.file && typeof e.progress === 'number') {
      files.set(e.file, e.progress);
      const avg = [...files.values()].reduce((a, b) => a + b, 0) / files.size;
      onProgress?.(`Downloading the model… ${Math.round(avg)}% (only the first time)`);
    }
  };
}

const loaded = new Map<string, Promise<Clip>>();
const wordsOnly = new Map<string, Promise<ClipText>>();

/** The full model: pictures and words (auto-tagging, indexing). */
export function loadClip(model: string, onProgress?: (msg: string) => void): Promise<Clip> {
  const hit = loaded.get(model);
  if (hit) return hit;

  const p = (async () => {
    onProgress?.('Loading the model engine…');
    const tf = await engine();
    const o = { progress_callback: progressReporter(onProgress) };
    const [tok, proc, textModel, visionModel] = await Promise.all([
      tf.AutoTokenizer.from_pretrained(model, o),
      tf.AutoProcessor.from_pretrained(model, o),
      tf.CLIPTextModelWithProjection.from_pretrained(model, o),
      tf.CLIPVisionModelWithProjection.from_pretrained(model, o)
    ]);
    onProgress?.('Model ready');

    const look = async (img: unknown) => {
      const inputs = await proc(img);
      const { image_embeds } = await visionModel(inputs);
      return rows(image_embeds)[0];
    };

    return {
      async texts(prompts: string[]) {
        const out: Float32Array[] = [];
        for (let i = 0; i < prompts.length; i += 16) {
          const inputs = tok(prompts.slice(i, i + 16), { padding: true, truncation: true });
          const { text_embeds } = await textModel(inputs);
          out.push(...rows(text_embeds));
        }
        return out;
      },
      async image(url: string) {
        return look(await tf.RawImage.read(url));
      },
      async imageBlob(blob: Blob) {
        return look(await tf.RawImage.fromBlob(blob));
      }
    };
  })().catch(e => { loaded.delete(model); throw e; });

  loaded.set(model, p);
  return p;
}

/** Only the words half (smart search) — about half the download. */
export function loadClipText(model: string, onProgress?: (msg: string) => void): Promise<ClipText> {
  const full = loaded.get(model);
  if (full) return full;
  const hit = wordsOnly.get(model);
  if (hit) return hit;

  const p = (async () => {
    onProgress?.('Getting smart search ready…');
    const tf = await engine();
    const o = { progress_callback: progressReporter(onProgress) };
    const [tok, textModel] = await Promise.all([
      tf.AutoTokenizer.from_pretrained(model, o),
      tf.CLIPTextModelWithProjection.from_pretrained(model, o)
    ]);
    onProgress?.('');
    return {
      async texts(prompts: string[]) {
        const inputs = tok(prompts, { padding: true, truncation: true });
        const { text_embeds } = await textModel(inputs);
        return rows(text_embeds);
      }
    };
  })().catch(e => { wordsOnly.delete(model); throw e; });

  wordsOnly.set(model, p);
  return p;
}

/** A direction squeezed into 512 bytes, safe for a URL. */
export function packVector(v: Float32Array): string {
  const bytes = new Uint8Array(v.length);
  for (let i = 0; i < v.length; i++) {
    const q = Math.max(-127, Math.min(127, Math.round(v[i] * 127)));
    bytes[i] = q & 0xff;
  }
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}