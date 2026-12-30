// Makes the ready-made picture of each day of a month's Dominion Clinic (wide 1200x630 and square 1080x1080), in the same design
// as December 2026, from the church's own photos in client/public/site.
//   node docs/share-cards/render-daily.cjs <month's days source .md> <out folder, e.g. client/public/daily-images/2027-01> [fr]
// With "fr" the words on the pictures are French and the files end in -fr.jpg (give the French source).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const [source, out, lang = 'en'] = process.argv.slice(2);
const WORDS = lang === 'fr'
  ? { book: 'CLINIQUE DE LA DOMINATION', day: 'JOUR', line: "L'enseignement du jour de The God Nation. Lisez, puis rejoignez-nous.", read: "Lire l'enseignement →" }
  : { book: 'DOMINION CLINIC', day: 'DAY', line: "Today's teaching from The God Nation. Read it, then join us.", read: "Read today's teaching →" };
const suffix = lang === 'fr' ? '-fr' : '';
const data = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(root, file)).toString('base64')}`;
const logo = data('client/public/leader-guide/img/logo.png', 'image/png');
// Photos used in turn, and where each is best cropped from (so faces stay in view above the words).
const PHOTOS = [
  ['prayer-group', '50% 35%'], ['unity-friends', '50% 25%'], ['discipleship-teaching', '50% 20%'], ['revival-worship', '50% 25%'],
  ['skills-learning', '40% 20%'], ['digital-online', '40% 25%'], ['mutual-support', '50% 25%'], ['hero-team', '50% 30%'],
  ['moments/prayer', '50% 25%'], ['role-online', '50% 25%'], ['session-room', '50% 60%'], ['moments/community', '50% 30%'],
  ['session-close', '50% 45%'], ['national-network', '50% 35%'], ['moments/leadership', '50% 20%'],
];

const days = [...fs.readFileSync(path.join(root, source), 'utf8').matchAll(/^\*\*DAY (\d+) \|[^\n]*\n+# (.+)$/gm)]
  .map((m) => ({ n: Number(m[1]), title: m[2].trim() }));

const page = (day, w, h) => {
  const square = h === w;
  const [name, at] = PHOTOS[(day.n - 1) % PHOTOS.length];
  const pad = square ? 72 : 64;
  return `<style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{width:${w}px;height:${h}px;overflow:hidden;font-family:Inter,sans-serif;background:#080e23;color:#fff;position:relative}
    .photo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:${at}}
    .shade{position:absolute;inset:0;background:${square
      ? 'linear-gradient(180deg,rgba(8,14,35,.05) 0%,rgba(8,14,35,.25) 42%,rgba(8,14,35,.90) 66%,#080e23 100%)'
      : 'linear-gradient(90deg,rgba(8,14,35,.93) 0%,rgba(8,14,35,.80) 45%,rgba(8,14,35,.30) 100%),linear-gradient(180deg,rgba(8,14,35,0) 40%,rgba(8,14,35,.75) 100%)'}}
    .brand{position:absolute;left:${pad}px;top:${square ? 56 : 40}px;display:flex;align-items:center;gap:16px;background:rgba(255,255,255,.95);border-radius:40px;padding:8px 28px 8px 10px}
    .brand img{width:${square ? 52 : 44}px;height:${square ? 52 : 44}px;border-radius:50%;object-fit:contain;background:#fff}
    .brand b{color:#0c1a4f;font-size:${square ? 22 : 19}px;letter-spacing:.16em}
    .words{position:absolute;left:${pad}px;right:${pad}px;bottom:${square ? 72 : 46}px}
    .pill{display:inline-block;background:#f2c94c;color:#0c1a4f;font-weight:800;font-size:${square ? 23 : 19}px;letter-spacing:.11em;border-radius:30px;padding:8px 20px}
    h1{font-weight:800;line-height:1.1;letter-spacing:-.01em;margin-top:${square ? 26 : 18}px;max-width:${square ? 936 : 800}px;text-wrap:balance}
    p{font-size:${square ? 30 : 24}px;color:#e8ecf8;margin-top:${square ? 30 : 18}px}
    .foot{display:flex;gap:${square ? 0 : 130}px;justify-content:${square ? 'space-between' : 'flex-start'};margin-top:${square ? 44 : 26}px;font-weight:700;font-size:${square ? 26 : 22}px}
    .foot span:last-child{color:#f2c94c}
  </style>
  <img class="photo" src="${data(`client/public/site/${name}.jpg`, 'image/jpeg')}"><div class="shade"></div>
  <div class="brand"><img src="${logo}"><b>THE GOD NATION</b></div>
  <div class="words"><span class="pill">${WORDS.book} · ${WORDS.day} ${day.n}</span><h1></h1>
    <p>${WORDS.line}</p>
    <div class="foot"><span>thegodnationacademy.org</span><span>${WORDS.read}</span></div></div>`;
};

(async () => {
  fs.mkdirSync(path.join(root, out), { recursive: true });
  const browser = await chromium.launch();
  for (const [kind, w, h] of [['wide', 1200, 630], ['square', 1080, 1080]]) {
    const tab = await browser.newPage({ viewport: { width: w, height: h } });
    for (const day of days) {
      await tab.setContent(page(day, w, h), { waitUntil: 'load' });
      // The title is as large as fits in the lines allowed.
      await tab.evaluate(({ title, big, lines }) => {
        const h1 = document.querySelector('h1');
        h1.textContent = title;
        let size = big;
        h1.style.fontSize = size + 'px';
        while (size > 34 && h1.getBoundingClientRect().height > lines * size * 1.1 + 4) h1.style.fontSize = (size -= 2) + 'px';
      }, { title: day.title, big: kind === 'square' ? 72 : 52, lines: kind === 'square' ? 3 : 2 });
      await tab.screenshot({ path: path.join(root, out, `day-${day.n}-${kind}${suffix}.jpg`), type: 'jpeg', quality: 80 });
    }
    await tab.close();
  }
  await browser.close();
  console.log(days.length, 'days');
})();
