import { useId } from 'react';

// 3D pictures drawn by the app itself (no downloads, sharp at every size), approved by the central admin on 12 December 2026:
// - Avatar3D: a brother or sister for someone without a photo, with their initials on a small gold badge;
// - the "clay 3D" icons of the bottom bar, and a little child's face for Me when we know nothing else.

export type Sex = 'MALE' | 'FEMALE';

const SKINS: [string, string][] = [
  ['#e0ac82', '#9a6034'],
  ['#c68a5e', '#7a4423'],
  ['#a86b43', '#5e3216'],
  ['#8a5532', '#4a2410'],
];
const BG: [string, string][] = [
  ['#dbeafe', '#93c5fd'],
  ['#fce7f3', '#f9a8d4'],
  ['#dcfce7', '#86efac'],
  ['#fef3c7', '#fcd34d'],
  ['#ede9fe', '#c4b5fd'],
  ['#ffedd5', '#fdba74'],
];
const SHIRT: [string, string][] = [
  ['#60a5fa', '#1d4ed8'],
  ['#334155', '#0b1530'],
  ['#34d399', '#047857'],
  ['#f472b6', '#be185d'],
  ['#a78bfa', '#6d28d9'],
  ['#fb923c', '#c2410c'],
];

/** A steady number from a text, so a person always gets the same look. */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('') || '?'
  );
}

function useIds(...names: string[]): Record<string, string> {
  const base = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return Object.fromEntries(names.map((n) => [n, `${n}${base}`]));
}

function Face({ lip, lipFill }: { lip: string; lipFill: string }) {
  return (
    <>
      {[20, 28].map((x) => (
        <g key={x}>
          <ellipse cx={x} cy={20.2} rx={1.5} ry={1.95} fill="#1b120c" />
          <circle cx={x + 0.55} cy={19.5} r={0.58} fill="#fff" />
        </g>
      ))}
      <path d="M18.2 16.8q1.8-1.1 3.6 0M26.2 16.8q1.8-1.1 3.6 0" stroke="#24140c" strokeWidth={1.15} fill="none" strokeLinecap="round" />
      <ellipse cx={17} cy={24.2} rx={2} ry={1.1} fill="#f472b6" opacity={0.3} />
      <ellipse cx={31} cy={24.2} rx={2} ry={1.1} fill="#f472b6" opacity={0.3} />
      <path d="M20.8 25q3.2 3 6.4 0" fill={lipFill} stroke={lip} strokeWidth={0.7} />
      <path d="M21.9 25.35q2.1.9 4.2 0" fill="#fff" opacity={0.92} />
    </>
  );
}

/**
 * A brother or sister in 3D, in a round frame, always the same for the same person (the look comes from `seed`). With `initials`,
 * a small gold badge at the corner shows them.
 */
export function Avatar3D({ sex, seed, size = 40, initials, label }: { sex: Sex; seed: string; size?: number; initials?: string | null; label?: string }) {
  const id = useIds('clip', 'skin', 'shirt', 'hair', 'bg', 'wrap');
  const h = seedOf(seed);
  const skin = SKINS[h % SKINS.length]!;
  const shirt = SHIRT[Math.floor(h / 7) % SHIRT.length]!;
  const bg = BG[Math.floor(h / 53) % BG.length]!;
  const variant = Math.floor(h / 331) % 2;
  const male = sex === 'MALE';
  const badge = initials && size >= 28;
  const fs = Math.max(8, Math.round(size * 0.2));
  return (
    <span role="img" aria-label={label} className="relative inline-block shrink-0" style={{ width: size, height: size }} data-testid="avatar-3d" data-sex={sex}>
      <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" style={{ display: 'block' }}>
        <defs>
          <clipPath id={id.clip}>
            <circle cx={24} cy={24} r={24} />
          </clipPath>
          <radialGradient id={id.skin} cx={0.38} cy={0.3} r={0.85}>
            <stop offset={0} stopColor={skin[0]} />
            <stop offset={1} stopColor={skin[1]} />
          </radialGradient>
          <linearGradient id={id.shirt} x1={0} y1={0} x2={0.35} y2={1}>
            <stop offset={0} stopColor={shirt[0]} />
            <stop offset={1} stopColor={shirt[1]} />
          </linearGradient>
          <radialGradient id={id.hair} cx={0.4} cy={0.2} r={0.9}>
            <stop offset={0} stopColor="#4b3020" />
            <stop offset={1} stopColor="#1f130b" />
          </radialGradient>
          <linearGradient id={id.bg} x1={0} y1={0} x2={1} y2={1}>
            <stop offset={0} stopColor={bg[0]} />
            <stop offset={1} stopColor={bg[1]} />
          </linearGradient>
          <linearGradient id={id.wrap} x1={0} y1={0} x2={0} y2={1}>
            <stop offset={0} stopColor="#fb7185" />
            <stop offset={1} stopColor="#be123c" />
          </linearGradient>
        </defs>
        <g clipPath={`url(#${id.clip})`}>
          <circle cx={24} cy={24} r={24} fill={`url(#${id.bg})`} />
          <circle cx={34} cy={10} r={10} fill="#fff" opacity={0.25} />
          {!male && variant === 0 && (
            <>
              <ellipse cx={24} cy={21} rx={12.6} ry={13.2} fill={`url(#${id.hair})`} />
              <circle cx={24} cy={6.2} r={5.8} fill={`url(#${id.hair})`} />
            </>
          )}
          {!male && variant === 1 && <path d="M11.5 22c-1.5 7 0 15 2 20h21c2-5 3.5-13 2-20z" fill={`url(#${id.hair})`} />}
          {male ? (
            <>
              <path d="M5 50c0-9.6 8-14.6 19-14.6S43 40.4 43 50Z" fill={`url(#${id.shirt})`} />
              <path d="M19.4 35.8 24 41l4.6-5.2-2.2-.8-2.4 2-2.4-2Z" fill="#fff" />
            </>
          ) : (
            <>
              <path d="M7 50c0-9 7.4-14 17-14s17 5 17 14Z" fill={`url(#${id.shirt})`} />
              <path d="M19.6 36.2q4.4 4.2 8.8 0" fill="none" stroke="#fff" strokeWidth={1.3} opacity={0.8} />
            </>
          )}
          <rect x={20.6} y={27} width={6.8} height={10} rx={2.4} fill={skin[1]} />
          <circle cx={13.7} cy={19.8} r={2.4} fill={`url(#${id.skin})`} />
          <circle cx={34.3} cy={19.8} r={2.4} fill={`url(#${id.skin})`} />
          {!male && (
            <>
              <circle cx={13.6} cy={23} r={1.2} fill="#f5c451" />
              <circle cx={34.4} cy={23} r={1.2} fill="#f5c451" />
            </>
          )}
          <ellipse cx={24} cy={19.4} rx={male ? 10.3 : 9.9} ry={11.4} fill={`url(#${id.skin})`} />
          {male ? (
            <>
              <path d="M13.7 17.2c0-7 4.6-10.8 10.3-10.8s10.3 3.8 10.3 10.8c-1.6-2.9-5.2-4.3-10.3-4.3s-8.7 1.4-10.3 4.3Z" fill={`url(#${id.hair})`} />
              {variant === 1 && (
                <path
                  d="M14.6 21.5c.4 6.4 4 10.4 9.4 10.4s9-4 9.4-10.4c-1.4 2.6-3.6 3.8-6.3 3.9-1 .1-2-.5-3.1-.5s-2.1.6-3.1.5c-2.7-.1-4.9-1.3-6.3-3.9Z"
                  fill={`url(#${id.hair})`}
                />
              )}
              <Face lip="#5b2215" lipFill="#7a2e1c" />
            </>
          ) : (
            <>
              {variant === 0 ? (
                <path d="M14 18.5c-.4-7.4 4.4-11.6 10-11.6 5.2 0 9.3 3 10 8.4-3.4-3.2-8-3.2-12.4-1.4-2.4 1-5 2.6-7.6 4.6Z" fill={`url(#${id.hair})`} />
              ) : (
                <>
                  <path d="M12.8 17.6c-.8-8 4.6-13 11.2-13s12 5 11.2 13c-3.2-2.4-7-3.4-11.2-3.4s-8 1-11.2 3.4Z" fill={`url(#${id.wrap})`} />
                  <path d="M15 9.5q9-4 18 0" stroke="#fde68a" strokeWidth={1} fill="none" opacity={0.8} />
                  <ellipse cx={29.5} cy={5.6} rx={5.5} ry={3.6} fill="#e11d48" transform="rotate(-18 29.5 5.6)" />
                </>
              )}
              <Face lip="#9d174d" lipFill="#be185d" />
              <path d="M18.1 18.2l-.9-.7M29.9 18.2l.9-.7" stroke="#1b120c" strokeWidth={0.7} strokeLinecap="round" />
            </>
          )}
          <ellipse cx={19.5} cy={12.6} rx={4} ry={1.5} fill="#fff" opacity={0.28} />
        </g>
        <circle cx={24} cy={24} r={23.4} fill="none" stroke="#fff" strokeOpacity={0.7} strokeWidth={1.2} />
      </svg>
      {badge && (
        <b
          className="absolute -bottom-0.5 -right-1 flex items-center justify-center rounded-full border-2 border-white bg-gradient-to-br from-amber-200 to-amber-500 font-extrabold leading-none tracking-wide text-brand-900 shadow"
          style={{ fontSize: fs, height: Math.round(fs * 1.75), minWidth: Math.round(fs * 1.75), padding: `0 ${Math.max(3, Math.round(size * 0.05))}px` }}
          data-testid="avatar-initials"
        >
          {initials}
        </b>
      )}
    </span>
  );
}

// ---------------------------------------------------------------- the bottom bar's clay 3D icons

function ClayDefs({ id }: { id: Record<string, string> }) {
  return (
    <>
      <filter id={id.clay} x="-30%" y="-30%" width="160%" height="170%">
        <feOffset in="SourceAlpha" dy={-2.2} result="o1" />
        <feGaussianBlur in="o1" stdDeviation={1.6} result="b1" />
        <feComposite in="SourceAlpha" in2="b1" operator="arithmetic" k2={1} k3={-1} result="in1" />
        <feFlood floodColor="#000" floodOpacity={0.28} />
        <feComposite in2="in1" operator="in" result="shade" />
        <feOffset in="SourceAlpha" dy={2} result="o2" />
        <feGaussianBlur in="o2" stdDeviation={1.4} result="b2" />
        <feComposite in="SourceAlpha" in2="b2" operator="arithmetic" k2={1} k3={-1} result="in2" />
        <feFlood floodColor="#fff" floodOpacity={0.55} />
        <feComposite in2="in2" operator="in" result="light" />
        <feMerge>
          <feMergeNode in="SourceGraphic" />
          <feMergeNode in="shade" />
          <feMergeNode in="light" />
        </feMerge>
      </filter>
      <filter id={id.drop} x="-30%" y="-30%" width="160%" height="180%">
        <feDropShadow dx={0} dy={2.4} stdDeviation={1.8} floodColor="#0b1530" floodOpacity={0.22} />
      </filter>
    </>
  );
}

function Lin({ id, a, b, x2 = 0, y2 = 1 }: { id: string; a: string; b: string; x2?: number; y2?: number }) {
  return (
    <linearGradient id={id} x1={0} y1={0} x2={x2} y2={y2}>
      <stop offset={0} stopColor={a} />
      <stop offset={1} stopColor={b} />
    </linearGradient>
  );
}

export type ClayIconName = 'chats' | 'home' | 'learn' | 'people' | 'assembly' | 'private';

export function ClayIcon({ name, size = 30 }: { name: ClayIconName; size?: number }) {
  const id = useIds('clay', 'drop', 'g1', 'g2', 'g3', 'g4');
  const u = (k: string) => `url(#${id[k]})`;
  let body: JSX.Element;
  let defs: JSX.Element;
  if (name === 'chats') {
    defs = (
      <>
        <Lin id={id.g1!} a="#6ea8ff" b="#2453e0" />
        <Lin id={id.g2!} a="#fde68a" b="#f59e0b" />
      </>
    );
    body = (
      <>
        <g filter={u('drop')}>
          <path d="M30 6h8a8 8 0 0 1 8 8v4a8 8 0 0 1-8 8h-.5l1.5 4-6-4H30a8 8 0 0 1-8-8v-4a8 8 0 0 1 8-8Z" fill={u('g2')} filter={u('clay')} />
          <path d="M12 13h16a9 9 0 0 1 9 9v6a9 9 0 0 1-9 9h-9l-7 6 1.6-6.4A9 9 0 0 1 3 28v-6a9 9 0 0 1 9-9Z" fill={u('g1')} filter={u('clay')} />
        </g>
        <ellipse cx={12} cy={17} rx={5} ry={1.8} fill="#fff" opacity={0.5} transform="rotate(-20 12 17)" />
        <g fill="#fff">
          <circle cx={13} cy={25} r={2.4} />
          <circle cx={20} cy={25} r={2.4} />
          <circle cx={27} cy={25} r={2.4} />
        </g>
      </>
    );
  } else if (name === 'home') {
    defs = (
      <>
        <Lin id={id.g1!} a="#fff7ed" b="#fcd9b6" />
        <Lin id={id.g2!} a="#ff7a7a" b="#e11d48" />
        <Lin id={id.g3!} a="#7cb4ff" b="#2453e0" />
        <radialGradient id={id.g4} cx={0.38} cy={0.3} r={0.85}>
          <stop offset={0} stopColor="#fef9c3" />
          <stop offset={1} stopColor="#facc15" />
        </radialGradient>
      </>
    );
    body = (
      <>
        <g filter={u('drop')}>
          <rect x={9} y={19} width={30} height={24} rx={5} fill={u('g1')} filter={u('clay')} />
          <path d="M24 5.5c1 0 2 .4 2.8 1L43 20.2c2 1.7.8 5-1.8 5H5.8c-2.6 0-3.8-3.3-1.8-5L21.2 6.5c.8-.6 1.8-1 2.8-1Z" fill={u('g2')} filter={u('clay')} />
          <path d="M19.5 43V35a4.5 4.5 0 0 1 9 0v8Z" fill={u('g3')} filter={u('clay')} />
          <circle cx={24} cy={18} r={3.2} fill={u('g4')} />
        </g>
        <ellipse cx={15} cy={12.5} rx={5} ry={1.5} fill="#fff" opacity={0.55} transform="rotate(-35 15 12.5)" />
      </>
    );
  } else if (name === 'learn') {
    defs = (
      <>
        <Lin id={id.g1!} a="#4ade80" b="#16a34a" />
        <Lin id={id.g2!} a="#6ea8ff" b="#2453e0" />
        <Lin id={id.g3!} a="#ffffff" b="#e2e8f0" />
        <Lin id={id.g4!} a="#fde68a" b="#f59e0b" />
      </>
    );
    body = (
      <>
        <g filter={u('drop')}>
          <rect x={6} y={30} width={36} height={12} rx={4} fill={u('g1')} filter={u('clay')} />
          <rect x={11} y={32.5} width={29} height={7} rx={2.5} fill={u('g3')} />
          <g transform="rotate(-6 25 23)">
            <rect x={9} y={17} width={32} height={13} rx={4} fill={u('g2')} filter={u('clay')} />
            <rect x={13} y={19.5} width={26} height={7} rx={2.5} fill={u('g3')} />
          </g>
          <path d="M30 5 42 10 30 15 18 10Z" fill="#1e293b" filter={u('clay')} />
          <path d="M23 12.2v4c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8v-4L30 15Z" fill="#334155" />
          <path d="M41 10.4v6" stroke={u('g4')} strokeWidth={1.6} strokeLinecap="round" />
          <circle cx={41} cy={17.2} r={1.6} fill={u('g4')} />
        </g>
      </>
    );
  } else if (name === 'assembly') {
    // A small church: the word "assembly".
    defs = (
      <>
        <Lin id={id.g1!} a="#ffffff" b="#dbe4f3" />
        <Lin id={id.g2!} a="#6ea8ff" b="#2453e0" />
        <Lin id={id.g3!} a="#fde68a" b="#f59e0b" />
      </>
    );
    body = (
      <g filter={u('drop')}>
        <rect x={10} y={22} width={28} height={21} rx={4} fill={u('g1')} filter={u('clay')} />
        <path d="M24 9.5 41 24.5a1.5 1.5 0 0 1-1 2.6H8a1.5 1.5 0 0 1-1-2.6Z" fill={u('g2')} filter={u('clay')} />
        <rect x={21.5} y={2.5} width={5} height={10} rx={1.5} fill={u('g3')} />
        <rect x={18.5} y={5} width={11} height={4} rx={1.5} fill={u('g3')} />
        <path d="M20 43v-7a4 4 0 0 1 8 0v7Z" fill={u('g2')} filter={u('clay')} />
        <circle cx={15.5} cy={31} r={2.3} fill="#93c5fd" />
        <circle cx={32.5} cy={31} r={2.3} fill="#93c5fd" />
      </g>
    );
  } else if (name === 'private') {
    // A chat bubble with a gold padlock: only the two of you.
    defs = (
      <>
        <Lin id={id.g1!} a="#c4b5fd" b="#7c3aed" />
        <Lin id={id.g2!} a="#fde68a" b="#f59e0b" />
      </>
    );
    body = (
      <>
        <g filter={u('drop')}>
          <path d="M12 8h24a9 9 0 0 1 9 9v9a9 9 0 0 1-9 9H22l-8 7 1.4-7.2A9 9 0 0 1 3 26v-9a9 9 0 0 1 9-9Z" fill={u('g1')} filter={u('clay')} />
          <rect x={26} y={26} width={18} height={15} rx={4} fill={u('g2')} filter={u('clay')} />
          <path d="M30 26.5v-3a5 5 0 0 1 10 0v3" fill="none" stroke="#d97706" strokeWidth={2.6} />
          <circle cx={35} cy={33} r={2} fill="#92400e" />
        </g>
        <g fill="#fff">
          <circle cx={13} cy={21.5} r={2.2} />
          <circle cx={20} cy={21.5} r={2.2} />
        </g>
      </>
    );
  } else {
    defs = (
      <>
        <radialGradient id={id.g1} cx={0.35} cy={0.3} r={0.9}>
          <stop offset={0} stopColor="#fdba74" />
          <stop offset={1} stopColor="#ea580c" />
        </radialGradient>
        <Lin id={id.g2!} a="#fdba74" b="#ea580c" />
        <radialGradient id={id.g3} cx={0.35} cy={0.3} r={0.9}>
          <stop offset={0} stopColor="#c4b5fd" />
          <stop offset={1} stopColor="#7c3aed" />
        </radialGradient>
        <Lin id={id.g4!} a="#c4b5fd" b="#6d28d9" />
      </>
    );
    body = (
      <g filter={u('drop')}>
        <circle cx={32} cy={13} r={6.5} fill={u('g1')} filter={u('clay')} />
        <path d="M21 38c0-8 4.8-13 11-13s11 5 11 13a3 3 0 0 1-3 3H24a3 3 0 0 1-3-3Z" fill={u('g2')} filter={u('clay')} />
        <circle cx={18} cy={16} r={7.5} fill={u('g3')} filter={u('clay')} />
        <path d="M5 41c0-9 5.6-14.5 13-14.5S31 32 31 41a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3Z" fill={u('g4')} filter={u('clay')} />
      </g>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }} data-testid={`clay-${name}`}>
      <defs>
        <ClayDefs id={id} />
        {defs}
      </defs>
      {body}
    </svg>
  );
}

/** The little child's face: the Me icon for someone with no photo who has not said brother or sister. */
export function ChildFace({ size = 30 }: { size?: number }) {
  const id = useIds('skin', 'shirt', 'hair', 'drop');
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }} data-testid="child-face">
      <defs>
        <radialGradient id={id.skin} cx={0.38} cy={0.32} r={0.85}>
          <stop offset={0} stopColor="#d9a27a" />
          <stop offset={1} stopColor="#8d5524" />
        </radialGradient>
        <Lin id={id.shirt!} a="#60a5fa" b="#1d4ed8" x2={0.3} />
        <radialGradient id={id.hair} cx={0.4} cy={0.2} r={0.9}>
          <stop offset={0} stopColor="#5a3a26" />
          <stop offset={1} stopColor="#24140c" />
        </radialGradient>
        <filter id={id.drop} x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx={0} dy={1.6} stdDeviation={1.3} floodColor="#0b1530" floodOpacity={0.25} />
        </filter>
      </defs>
      <g filter={`url(#${id.drop})`}>
        <path d="M9 47c0-8 6.5-12.5 15-12.5S39 39 39 47Z" fill={`url(#${id.shirt})`} />
        <path d="M20 34.6q4 4 8 0" stroke="#fff" strokeWidth={1.6} fill="none" opacity={0.8} />
        <rect x={20.5} y={29} width={7} height={6} rx={2} fill="#8d5524" />
        <circle cx={12.6} cy={19.5} r={2.8} fill={`url(#${id.skin})`} />
        <circle cx={35.4} cy={19.5} r={2.8} fill={`url(#${id.skin})`} />
        <circle cx={24} cy={19} r={11.6} fill={`url(#${id.skin})`} />
        <path d="M12.6 17c0-7.5 5-11 11.4-11s11.4 3.5 11.4 11c-2-3-5-4.2-7.5-4.6-2.6 1.6-6.4 2-9.6.6-2.2.8-4.2 1.8-5.7 3.6Z" fill={`url(#${id.hair})`} />
        {[19.6, 28.4].map((x) => (
          <g key={x}>
            <ellipse cx={x} cy={20.5} rx={1.7} ry={2.2} fill="#1b120c" />
            <circle cx={x + 0.6} cy={19.7} r={0.65} fill="#fff" />
          </g>
        ))}
        <ellipse cx={16.8} cy={24.4} rx={2.2} ry={1.3} fill="#f472b6" opacity={0.35} />
        <ellipse cx={31.2} cy={24.4} rx={2.2} ry={1.3} fill="#f472b6" opacity={0.35} />
        <path d="M20.4 25q3.6 3.4 7.2 0" fill="#7a2e1c" stroke="#5b2215" strokeWidth={0.6} />
        <path d="M21.6 25.4q2.4 1 4.8 0" fill="#fff" opacity={0.9} />
      </g>
    </svg>
  );
}
