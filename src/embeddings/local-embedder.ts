// Lazy-loaded pipeline — avoid 25MB ONNX model load on every hook call

/* eslint-disable @typescript-eslint/no-explicit-any */
let pipeInstance: any = null;

export async function getEmbedder(): Promise<any> {
  if (pipeInstance) return pipeInstance;
  // Dynamic import: @xenova/transformers ships CJS with no bundled TS types
  const xeno = await import('@xenova/transformers');
  const pipeline = (xeno as any).pipeline ?? (xeno as any).default?.pipeline;
  pipeInstance = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
  return pipeInstance;
}

export async function embed(text: string): Promise<number[]> {
  const embedder = await getEmbedder();
  const output: any = await embedder(text.slice(0, 512), { pooling: 'mean', normalize: true });
  return Array.from(output.data as Float32Array);
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  const results: number[][] = [];
  for (const text of texts) {
    results.push(await embed(text));
  }
  return results;
}
