import { useEffect, useState } from 'react';
import { api } from './api';
import type { Sex } from '../components/avatar3d';

// Who is a brother and who a sister, for the avatars of people without a photo. The pictures on a screen ask together: one small
// request for all of them, remembered on the phone (so the next time, and offline, the avatars show at once).

const STORE = 'person-sex:v1';
const known = new Map<string, Sex | null>();
const listeners = new Map<string, Set<() => void>>();
let queue = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let loaded = false;

function loadStore() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = window.localStorage.getItem(STORE);
    const data = raw ? (JSON.parse(raw) as Record<string, Sex>) : {};
    for (const [id, sex] of Object.entries(data)) if (sex === 'MALE' || sex === 'FEMALE') known.set(id, sex);
  } catch {
    // nothing kept
  }
}

function saveStore() {
  try {
    const out: Record<string, Sex> = {};
    for (const [id, sex] of known) if (sex) out[id] = sex;
    window.localStorage.setItem(STORE, JSON.stringify(out));
  } catch {
    // storage full or blocked: fine
  }
}

function notify(id: string) {
  for (const fn of listeners.get(id) ?? []) fn();
}

async function flush() {
  timer = null;
  const ids = [...queue];
  queue = new Set();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    try {
      const r = await api.get<{ sexes: Record<string, Sex> }>(`/api/member/people-sex?ids=${chunk.map(encodeURIComponent).join(',')}`);
      for (const id of chunk) {
        const before = known.get(id);
        const now = r.sexes[id] ?? null;
        known.set(id, now);
        if (before !== now) notify(id);
      }
      saveStore();
    } catch {
      // Offline or not signed in: keep what we have (asked again next time the app opens).
    }
  }
}

const asked = new Set<string>();

function ask(id: string) {
  if (asked.has(id)) return;
  asked.add(id);
  queue.add(id);
  if (!timer) timer = setTimeout(() => void flush(), 40);
}

/** Tell the avatars at once (after the member set their own, or the admin set someone's). */
export function rememberSex(personId: string, sex: Sex | null) {
  loadStore();
  known.set(personId, sex);
  saveStore();
  notify(personId);
}

export function usePersonSex(personId: string | null | undefined, enabled = true): Sex | null {
  loadStore();
  const [, force] = useState(0);
  useEffect(() => {
    if (!personId || !enabled) return;
    const fn = () => force((n) => n + 1);
    const set = listeners.get(personId) ?? new Set();
    set.add(fn);
    listeners.set(personId, set);
    ask(personId);
    return () => {
      set.delete(fn);
    };
  }, [personId, enabled]);
  return personId ? (known.get(personId) ?? null) : null;
}
