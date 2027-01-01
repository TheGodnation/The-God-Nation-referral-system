import { spawn } from 'child_process';
import { promises as fs, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { fetchChecked } from './asrFiles';
import { ffmpegAvailable, runFfmpeg } from './prayerMixServer';

// Writing a voice message down on this server with TinyASR (Apache 2.0): Claude then corrects and translates the words
// (lib/translation.ts). It runs in a process of its own, one message at a time, at low priority, and its memory
// is given back when it ends.

/** 15 minutes, the longest voice message the app records. */
const MAX_SECONDS = 15 * 60;
/** The server is small (512 MB) and a run takes about 215 MB: when the app already holds this much, the usual service writes instead. */
const BUSY_BYTES = 280 * 1024 * 1024;

export const CHILD = `
const fs = require('fs'); const zlib = require('zlib');
const p = JSON.parse(process.argv[1]);
const wasm = new WebAssembly.Module(fs.readFileSync(p.wasm));
const now = () => performance.now() / 1000;
// An engine of its own for each step, so that the memory of one is free before the next.
const engine = () => {
  const x = new WebAssembly.Instance(wasm, { env: { now } }).exports;
  const mem = () => new Uint8Array(x.memory.buffer);
  const put = (b) => { const at = x.tinyasr_alloc(b.length); mem().set(b, at); return [at, b.length]; };
  const drop = (a) => x.tinyasr_dealloc(a[0], a[1]);
  const str = (at) => { if (!at) return ''; const m = mem(); let e = at; while (m[e]) e++; return Buffer.from(m.slice(at, e)).toString('utf8'); };
  const cstr = (s) => put(Buffer.from(s + '\\0'));
  const withAudio = (a, f) => { const at = x.tinyasr_alloc(a.length * 4); new Float32Array(x.memory.buffer, at, a.length).set(a); try { return f(at); } finally { x.tinyasr_dealloc(at, a.length * 4); } };
  return { x, put, drop, str, cstr, withAudio };
};
const unzip = (f) => zlib.gunzipSync(fs.readFileSync(f));
// The sound is read from the disk a piece at a time, never all at once.
const sound = fs.openSync(p.pcm, 'r');
const read = (from, samples) => { const b = Buffer.alloc(samples * 4); const n = fs.readSync(sound, b, 0, b.length, from * 4); return new Float32Array(b.buffer, b.byteOffset, Math.floor(n / 4)); };

// English or French, from the first half minute.
if (p.step === 'detect') {
  const detect = () => {
  const e = engine();
  const file = e.put(unzip(p.lid)); const lid = e.x.tinylid_load(file[0], file[1]); e.drop(file);
  const v = e.put(unzip(p.vad)); e.x.tinylid_set_vad(lid, v[0], v[1]); e.drop(v);
  const cand = e.cstr('en,fr'); const out = e.x.tinyasr_alloc(32); const prob = e.x.tinyasr_alloc(4);
  const first = read(0, 30 * 16000);
  const heard = e.withAudio(first, (at) => e.x.tinylid_detect(lid, at, first.length, cand[0], out, 32, prob));
    return { lang: e.str(out).startsWith('fr') ? 'fr' : 'en', sure: heard === 0 ? 0 : new Float32Array(e.x.memory.buffer, prob, 1)[0] };
  };
  process.stdout.write(JSON.stringify(detect()));
} else {
  const lang = p.lang;
  let text = '';
  const e = engine();
  const x = e.x;
  const model = e.put(unzip(p[lang])); const vad = e.put(unzip(p.vad)); const err = x.tinyasr_alloc(512);
  const m = x.tinyasr_load(model[0], model[1], vad[0], vad[1], err, 512); e.drop(model); e.drop(vad);
  if (!m) throw new Error(e.str(err));
  const para = e.put(unzip(p.para)); x.tinyasr_set_para(m, para[0], para[1], err, 512); e.drop(para);
  const code = e.cstr(lang); const file = x.tinyasr_file_new(m, code[0], 4, err, 512); e.drop(code);
  if (!file) throw new Error(e.str(err));
  const drain = () => { for (let r; (r = x.tinyasr_file_next(file));) for (const w of JSON.parse(e.str(r))) text += (text && !w.join && !text.endsWith('\\n') ? ' ' : '') + w.text; };
  for (let off = 0; ; off += 80000) {
    const piece = read(off, 80000);
    if (!piece.length) break;
    e.withAudio(piece, (at) => x.tinyasr_file_push(file, at, piece.length));
    drain();
  }
  x.tinyasr_file_finish(file); drain();
  process.stdout.write(JSON.stringify({ text: text.trim() }));
}
`;

function runChild<T>(files: Record<string, string>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--max-old-space-size=64', '--max-semi-space-size=2', '-e', CHILD, JSON.stringify(files)], { stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      // It only takes what is left of the server, and if memory runs out it is the one to go, never the app itself.
      if (p.pid) {
        os.setPriority(p.pid, 15);
        writeFileSync(`/proc/${p.pid}/oom_score_adj`, '1000');
      }
    } catch {
      /* not allowed here: it runs as usual */
    }
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += String(d)));
    p.stderr.on('data', (d) => (err = (err + String(d)).slice(-500)));
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`ended ${code}: ${err}`));
      try {
        resolve(JSON.parse(out));
      } catch {
        reject(new Error('no answer'));
      }
    });
  });
}

/** Below this, English or French is not certain enough: a wrong guess writes nonsense that reads as if it were right. */
const SURE = 0.7;
/** With this many already waiting, the usual service writes the next one, so that nobody waits long. */
const MAX_WAITING = 3;
let line: Promise<unknown> = Promise.resolve();
let waiting = 0;

/** The words of a recording, or null when this server cannot do it just now (the caller then uses the usual service). */
export function transcribeOnServer(audio: Buffer): Promise<{ lang: 'en' | 'fr'; text: string } | null> {
  if (waiting > MAX_WAITING) return Promise.resolve(null);
  waiting += 1;
  const run = line.then(async () => {
    if (!(await ffmpegAvailable()) || process.memoryUsage().rss > BUSY_BYTES) return null;
    const started = Date.now();
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asr-'));
    try {
      const inFile = path.join(dir, 'in');
      const pcm = path.join(dir, 'pcm');
      await fs.writeFile(inFile, audio);
      await runFfmpeg(['-v', 'error', '-y', '-i', inFile, '-t', String(MAX_SECONDS + 1), '-ac', '1', '-ar', '16000', '-f', 'f32le', pcm]);
      const seconds = (await fs.stat(pcm)).size / 4 / 16000;
      if (seconds > MAX_SECONDS) return null;
      // One file at a time.
      const files: Record<string, string> = { pcm };
      for (const [as, name] of [['wasm', 'tinyasr.wasm'], ['vad', 'vad.onnx.gz'], ['lid', 'lid.bin.gz'], ['para', 'para.tpar.gz'], ['en', 'en.tzf.gz'], ['fr', 'fr.tzf.gz']]) files[as!] = await fetchChecked(name!);
      const guess = await runChild<{ lang: 'en' | 'fr'; sure: number }>({ ...files, step: 'detect' }, 5 * 60_000);
      // Not sure enough: the usual service writes it, and the big model is not even loaded.
      if (guess.sure < SURE) {
        console.log('[asr] not sure of the language, left to the usual service', { sure: Number(guess.sure.toFixed(2)) });
        return null;
      }
      const { text } = await runChild<{ text: string }>({ ...files, step: 'write', lang: guess.lang }, 15 * 60_000);
      const made = { lang: guess.lang, sure: guess.sure, text };
      console.log('[asr] written on this server', { seconds: Math.round(seconds), tookSeconds: Math.round((Date.now() - started) / 1000), language: made.lang, sure: Number(made.sure.toFixed(2)), words: made.text.split(/\s+/).length });
      return made;
    } catch (err) {
      console.error('[asr] could not write on this server', { error: err instanceof Error ? err.message : String(err) });
      return null;
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
  line = run;
  return run.finally(() => {
    waiting -= 1;
  });
}
