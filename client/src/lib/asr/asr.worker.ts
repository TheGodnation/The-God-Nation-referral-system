// Writes a voice message down on this phone with TinyASR (github.com/dkaraush/tinyasr, Apache 2.0), in a worker so the screen stays
// free. The sound is never sent anywhere. The model files come from our own server once and are kept on the phone.
export const ASR_CACHE = 'god-nation-asr-v1';
export type AsrReply = { type: 'download'; mb: number; total: number } | { type: 'listen'; percent: number } | { type: 'done'; text: string; lang: 'en' | 'fr' } | { type: 'error'; reason: 'phone' | 'network' | 'silent' | 'failed' };

const ctx = self as unknown as { postMessage: (m: AsrReply) => void; onmessage: ((e: MessageEvent<{ pcm: Float32Array }>) => void) | null };

class Reason extends Error {
  constructor(public reason: 'phone' | 'network' | 'silent' | 'failed') {
    super(reason);
  }
}

// The sizes of the files (server: routes/asrModels.ts): the count shown is one count over all of them, never one per file.
const SIZES: Record<string, number> = {
  'tinyasr.wasm': 885977,
  'tinyasr-relaxed.wasm': 881201,
  'vad.onnx.gz': 1936861,
  'lid.bin.gz': 3878012,
  'para.tpar.gz': 714848,
  'en.tzf.gz': 32201841,
  'fr.tzf.gz': 32274593,
};
const PIECE = 512 * 1024;
const STALL_MS = 60_000;
const have = new Map<string, number>();
const total = ['tinyasr-relaxed.wasm', 'vad.onnx.gz', 'lid.bin.gz', 'para.tpar.gz', 'en.tzf.gz'].reduce((n, f) => n + SIZES[f]!, 0);
function tell(name: string, bytes: number) {
  have.set(name, bytes);
  const got = [...have.values()].reduce((a, b) => a + b, 0);
  ctx.postMessage({ type: 'download', mb: Math.min(Math.round(total / 1e6), Math.floor(got / 1e6)), total: Math.round(total / 1e6) });
}

/** One piece of a file. A slow network is waited for; one that says nothing for a minute, or drops, is asked again. */
async function piece(url: string, from: number, to: number, seen: (bytes: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  for (let attempt = 0; ; attempt += 1) {
    const stop = new AbortController();
    let timer = setTimeout(() => stop.abort(), STALL_MS);
    try {
      const res = await fetch(url, { credentials: 'include', headers: { Range: `bytes=${from}-${to}` }, signal: stop.signal });
      if (res.status !== 206 || !res.body) throw new Error(`answered ${res.status}`);
      const reader = res.body.getReader();
      const data = new Uint8Array(to - from + 1);
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        clearTimeout(timer);
        timer = setTimeout(() => stop.abort(), STALL_MS);
        data.set(value, got);
        got += value.length;
        seen(got);
      }
      if (got !== data.length) throw new Error('cut');
      return data;
    } catch {
      if (attempt >= 5) throw new Reason('network');
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
}

/** A file of the engine: from the phone when it is there, else brought in pieces, each kept as it arrives, so that a dropped
 *  network or a closed app carries on where it stopped. */
async function fetchKept(name: string): Promise<ArrayBuffer> {
  const url = `/api/asr/${name}`;
  const cache = await caches.open(ASR_CACHE);
  const kept = await cache.match(url);
  if (kept) {
    have.set(name, SIZES[name]!);
    return kept.arrayBuffer();
  }
  const size = SIZES[name]!;
  const parts: Uint8Array[] = [];
  for (let from = 0, i = 0; from < size; from += PIECE, i += 1) {
    const key = `${url}?part=${i}`;
    const done = await cache.match(key);
    let data = done ? new Uint8Array(await done.arrayBuffer()) : null;
    if (!data) {
      data = await piece(url, from, Math.min(size, from + PIECE) - 1, (got) => tell(name, from + got));
      await cache.put(key, new Response(data.slice(0))).catch(() => {});
    }
    parts.push(data);
    tell(name, from + data.length);
  }
  const whole = await new Blob(parts as BlobPart[]).arrayBuffer();
  await cache.put(url, new Response(whole.slice(0))).catch(() => {});
  for (let i = 0; i < parts.length; i += 1) await cache.delete(`${url}?part=${i}`).catch(() => {});
  return whole;
}

const unzip = async (name: string) => new Uint8Array(await new Response(new Blob([await fetchKept(name)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

async function transcribe(pcm: Float32Array): Promise<{ text: string; lang: 'en' | 'fr' }> {
  if (typeof WebAssembly === 'undefined' || typeof DecompressionStream === 'undefined' || typeof caches === 'undefined') throw new Reason('phone');
  // The faster build where this phone's browser has it (the same words).
  const fast = await fetchKept('tinyasr-relaxed.wasm');
  const wasm = WebAssembly.validate(fast) ? fast : await fetchKept('tinyasr.wasm');
  if (!WebAssembly.validate(wasm)) throw new Reason('phone');
  const module = await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const x = (module as WebAssembly.WebAssemblyInstantiatedSource).instance.exports as any;
  const bytes = () => new Uint8Array(x.memory.buffer);
  const put = (b: Uint8Array): [number, number] => {
    const p = x.tinyasr_alloc(b.length);
    bytes().set(b, p);
    return [p, b.length];
  };
  const str = (p: number) => {
    if (!p) return '';
    const m = bytes();
    let e = p;
    while (m[e]) e += 1;
    return new TextDecoder().decode(m.slice(p, e));
  };
  const cstr = (s: string) => put(new TextEncoder().encode(`${s}\0`));
  const drop = ([p, n]: [number, number]) => x.tinyasr_dealloc(p, n);
  const withAudio = <T>(a: Float32Array, f: (p: number) => T): T => {
    const p = x.tinyasr_alloc(a.length * 4);
    new Float32Array(x.memory.buffer, p, a.length).set(a);
    try {
      return f(p);
    } finally {
      x.tinyasr_dealloc(p, a.length * 4);
    }
  };

  // English or French: the small language model says which.
  const vadBytes = await unzip('vad.onnx.gz');
  const lidFile = put(await unzip('lid.bin.gz'));
  const lid = x.tinylid_load(lidFile[0], lidFile[1]);
  drop(lidFile);
  if (!lid) throw new Reason('failed');
  const vadForLid = put(vadBytes);
  x.tinylid_set_vad(lid, vadForLid[0], vadForLid[1]);
  drop(vadForLid);
  const candidates = cstr('en,fr');
  const out = x.tinyasr_alloc(32);
  const prob = x.tinyasr_alloc(4);
  const heard = withAudio(pcm, (p) => x.tinylid_detect(lid, p, pcm.length, candidates[0], out, 32, prob));
  if (heard === 0) throw new Reason('silent');
  const lang: 'en' | 'fr' = str(out).startsWith('fr') ? 'fr' : 'en';
  drop(candidates);
  x.tinylid_free(lid);

  const model = put(await unzip(`${lang}.tzf.gz`));
  const vad = put(vadBytes);
  const err = x.tinyasr_alloc(512);
  const m = x.tinyasr_load(model[0], model[1], vad[0], vad[1], err, 512);
  drop(model);
  drop(vad);
  if (!m) throw new Reason('failed');
  // Paragraphs, for long messages.
  const para = put(await unzip('para.tpar.gz'));
  x.tinyasr_set_para(m, para[0], para[1], err, 512);
  drop(para);
  const code = cstr(lang);
  const file = x.tinyasr_file_new(m, code[0], 1, err, 512);
  drop(code);
  if (!file) throw new Reason('failed');
  let text = '';
  const drain = () => {
    for (let r; (r = x.tinyasr_file_next(file)); ) for (const w of JSON.parse(str(r)) as { text: string; join?: boolean }[]) text += (text && !w.join && !text.endsWith('\n') ? ' ' : '') + w.text;
  };
  // Five seconds at a time.
  for (let off = 0; off < pcm.length; off += 80_000) {
    const piece = pcm.subarray(off, off + 80_000);
    withAudio(piece, (p) => x.tinyasr_file_push(file, p, piece.length));
    drain();
    ctx.postMessage({ type: 'listen', percent: Math.min(99, Math.round((100 * (off + piece.length)) / pcm.length)) });
  }
  x.tinyasr_file_finish(file);
  drain();
  if (!text.trim()) throw new Reason('silent');
  return { text: text.trim(), lang };
}

ctx.onmessage = async (e) => {
  try {
    ctx.postMessage({ type: 'done', ...(await transcribe(e.data.pcm)) });
  } catch (err) {
    ctx.postMessage({ type: 'error', reason: err instanceof Reason ? err.reason : 'failed' });
  }
};
