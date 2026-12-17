/*
 * Runs the CLIP image model in the browser (admin pages only — see next.config.mjs).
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

// typed as plain string so TypeScript doesn't try to resolve the URL as a package
const CDN: string = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';
export const MODEL = 'Xenova/clip-vit-base-patch32';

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

let loading: Promise<Clip> | null = null;

export function loadClip(onProgress?: (msg: string) => void): Promise<Clip> {
  if (loading) return loading;
  loading = (async () => {
    onProgress?.('Loading the model engine…');
    const tf = (await import(/* webpackIgnore: true */ CDN)) as TF;
    tf.env.allowLocalModels = false;

    const files = new Map<string, number>();
    const progress_callback = (p: { status?: string; file?: string; progress?: number }) => {
      if (p.status === 'progress' && p.file && typeof p.progress === 'number') {
        files.set(p.file, p.progress);
        const avg = [...files.values()].reduce((a, b) => a + b, 0) / files.size;
        onProgress?.(`Downloading the model… ${Math.round(avg)}% (only the first time)`);
      }
    };
    const o = { progress_callback };

    const [tok, proc, textModel, visionModel] = await Promise.all([
      tf.AutoTokenizer.from_pretrained(MODEL, o),
      tf.AutoProcessor.from_pretrained(MODEL, o),
      tf.CLIPTextModelWithProjection.from_pretrained(MODEL, o),
      tf.CLIPVisionModelWithProjection.from_pretrained(MODEL, o)
    ]);
    onProgress?.('Model ready');

    return {
      async texts(prompts: string[]) {
        const inputs = tok(prompts, { padding: true, truncation: true });
        const { text_embeds } = await textModel(inputs);
        return rows(text_embeds);
      },
      async image(url: string) {
        const img = await tf.RawImage.read(url);
        const inputs = await proc(img);
        const { image_embeds } = await visionModel(inputs);
        return rows(image_embeds)[0];
      }
    };
  })().catch(e => { loading = null; throw e; });
  return loading;
}