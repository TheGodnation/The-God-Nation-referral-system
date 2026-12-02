#!/usr/bin/env node
// Builds the phone edition of a Dominion Clinic month's book: small pages, large clear text, one column, so it reads like the
// Leadership Academy books on a phone (about four phone pages to one normal page) — no zooming, no scrolling sideways — and
// designed in the cover's navy and gold: each day opens with a banner, the parts of the day are cards (steps, Remember, the
// declaration to say, Share, Source) and the five questions are tidy cards with lettered answers.
//
//   node tools/clinic-book/build-phone-pdf.cjs <book.docx> <out.pdf> [cover.jpg]
//
// With a cover picture, it becomes the first page (the whole page, never stretched; the rest of the page in the cover's navy).
// Needs pandoc (Word -> HTML), jsdom, the pre-installed Playwright Chromium (HTML -> PDF) and pdfunite (to put the cover first).
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { JSDOM } = require('jsdom');

const [, , input, output, cover] = process.argv;
const SITE = 'https://thegodnationacademy.org';
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
/** "TUESDAY, 1 DECEMBER 2026" -> "2026-12-01" (the day's address on the website). */
function dateKey(line) {
  const m = /(\d{1,2})\s+([A-Z]+)\s+(\d{4})/i.exec(line);
  if (!m) return null;
  const month = MONTHS.indexOf(m[2].toUpperCase()) + 1;
  return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
// What the Digital Home is, said once at the front and again under each day's questions (the founder's wording).
const HOME_FRONT = [
  'Every teaching in this book is also taught each day in The God Nation Digital Home, in the HQ Assembly. After you read the day\'s teaching, go to The God Nation Digital Home and answer its five questions there. Your score is recorded every day.',
  'Your correct answers earn King\'s Tokens. King\'s Tokens are our blockchain project, and they are coming soon. Being early and faithful from the first day is an advantage, so do not miss a day.',
];
const HOME_DAY = 'This teaching is also taught in The God Nation Digital Home, in the HQ Assembly, on its day. Answer these five questions there, where your score is recorded every day. Your correct answers earn King\'s Tokens. King\'s Tokens are our blockchain project, and they are coming soon. Being early and faithful from the first day is an advantage, so do not miss a day.';
// The invitation shared with a day (the same words as the app's Share button).
const shareText = (title, link) => `📖 Today's teaching from The God Nation: "${title}"\n\nThe God Nation brings born-again Christians across Cameroon together as one family: we pray, study the Word and grow together, support one another, and train leaders to carry the Gospel through modern media.\n\nRead today's teaching, then join us. 👉 ${link}`;
if (!input || !output) {
  console.error('usage: build-phone-pdf.cjs <book.docx> <out.pdf> [cover.jpg]');
  process.exit(1);
}

const raw = execFileSync('pandoc', [input, '-t', 'html', '--wrap=none'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const dom = new JSDOM(`<!doctype html><html><body>${raw}</body></html>`);
const doc = dom.window.document;
const body = doc.body;
const el = (tag, cls, html) => {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};
const textOf = (n) => (n.textContent || '').replace(/\s+/g, ' ').trim();
const firstStrong = (p) => (p.firstElementChild && p.firstElementChild.tagName === 'STRONG' && p.firstChild === p.firstElementChild ? textOf(p.firstElementChild) : '');

// Word's indented paragraphs come as <blockquote>: their content is laid out by the design below, so they are unwrapped.
for (const bq of [...body.querySelectorAll('blockquote')]) {
  bq.replaceWith(...bq.childNodes);
}
// A list item that only wraps a paragraph keeps just the text.
for (const li of [...body.querySelectorAll('li')]) {
  if (li.children.length === 1 && li.firstElementChild.tagName === 'P') li.innerHTML = li.firstElementChild.innerHTML;
}

// 1. The title page: everything before "Contents".
const contents = body.querySelector('h1#contents');
const front = [];
while (body.firstChild && body.firstChild !== contents) front.push(body.removeChild(body.firstChild));
const paras = front.filter((n) => n.tagName === 'P').map((p) => textOf(p));
const find = (re) => paras.find((p) => re.test(p)) ?? '';
const titlePage = el(
  'section',
  'cover',
  `<p class="brand">THE GOD NATION</p><div class="rule"></div>
   <h1 class="cover-title">Dominion<br/>Clinic</h1>
   <p class="cover-month">${find(/^Month \d+/)}</p>
   <p class="cover-sub">${paras[3] ?? ''}</p><div class="rule"></div>
   <p class="cover-dates">${find(/daily teachings/)}<br/>${find(/^\d+ to \d+/)}</p>
   <p class="cover-author">${find(/^Evangelist/)}</p>
   <p class="cover-pub">${find(/Media Ministry$/)}<br/>${find(/Cameroon$/)}</p>`,
);
const rights = el('section', 'rights');
for (const n of front) if (n.tagName === 'P' && /©|reserved|Published by|Scripture quotations|taught daily/.test(textOf(n))) rights.appendChild(n);
body.prepend(titlePage, rights);

// 2. The contents: "Day N Title" then the date.
for (const p of [...body.querySelectorAll('p')]) {
  const m = /^Day (\d+) (.*)$/.exec(firstStrong(p));
  if (!m) continue;
  const date = textOf(p).slice(textOf(p.firstElementChild).length).trim();
  p.replaceWith(el('p', 'toc', `<span class="toc-n">${m[1]}</span><span class="toc-t">${m[2]}<em>${date}</em></span>`));
}

// 3. Parts that are not days (Contents, A Word From the Author, Introduction...) start on a new page with an ornament.
for (const h of [...body.querySelectorAll('h1')]) {
  if (h.closest('.cover')) continue;
  h.classList.add('part');
}

// 3b. Right after "How to Use This Book": a page about the Digital Home, the daily questions and King's Tokens.
{
  const how = [...body.querySelectorAll('h1')].find((h) => /how to use this book/i.test(textOf(h)));
  let next = how ? how.nextElementSibling : null;
  while (next && next.tagName !== 'H1') next = next.nextElementSibling;
  const page = el('section', 'home-page', `<h1 class="part">Each Day in The God Nation Digital Home</h1>${HOME_FRONT.map((t) => `<p>${t}</p>`).join('')}<div class="home-badge">👑 King's Tokens · coming soon</div>`);
  if (next) next.before(page);
}

// 4. Each day.
for (const p of [...body.querySelectorAll('p')]) {
  const m = /^DAY (\d+)$/.exec(firstStrong(p));
  if (!m) continue;
  const date = textOf(p).replace(/^DAY \d+\s*/, '');
  const h1 = p.nextElementSibling;
  if (!h1 || h1.tagName !== 'H1') continue;
  const banner = el('header', 'day-banner', `<div class="day-top"><span class="day-no">DAY ${m[1]}</span><span class="day-date">${date}</span></div><h1 class="day-title">${h1.innerHTML}</h1><div class="day-rule"></div>`);
  banner.dataset.date = dateKey(date) ?? '';
  banner.dataset.title = textOf(h1);
  p.replaceWith(banner);
  h1.remove();
  // The opening paragraph starts with a large gold capital.
  const lead = banner.nextElementSibling;
  if (lead && lead.tagName === 'P') lead.classList.add('lead');
}

// 5. The day's practice: "Start with this today" (steps, Today), Remember, Say, Share, Source.
for (const h2 of [...body.querySelectorAll('h2')]) {
  if (!/^START WITH THIS TODAY/.test(textOf(h2))) continue;
  const parts = [];
  let n = h2.nextElementSibling;
  while (n && n.tagName !== 'H2' && !n.classList.contains('day-banner') && n.tagName !== 'H1') {
    parts.push(n);
    n = n.nextElementSibling;
  }
  const steps = el('ol', 'steps');
  let today = null;
  let rememberList = null;
  let say = null;
  let share = null;
  let source = null;
  let afterRemember = false;
  for (const q of parts) {
    const label = q.tagName === 'P' ? firstStrong(q) : '';
    if (q.tagName === 'UL' && afterRemember) {
      rememberList = q;
      afterRemember = false;
      continue;
    }
    if (/^\d+\./.test(label)) {
      const li = el('li', '', q.innerHTML.replace(/^<strong>\d+\.\s*/, '<strong>'));
      steps.appendChild(li);
    } else if (/^TODAY/.test(label)) today = q.innerHTML.replace(/^<strong>TODAY\.?<\/strong>\s*/, '');
    else if (/^REMEMBER/.test(label)) afterRemember = true;
    else if (/^SAY/.test(label)) say = q.innerHTML.replace(/^<strong>SAY:?<\/strong>\s*/, '');
    else if (/^SHARE/.test(label)) share = q.innerHTML.replace(/^<strong>SHARE:?<\/strong>\s*/, '');
    else if (/^SOURCE/.test(label)) source = q.innerHTML.replace(/^<strong>SOURCE:?\s*/, '<strong>');
    else continue;
  }
  const block = el('section', 'practice');
  block.appendChild(el('div', 'card start', `<p class="card-label">✦ Start with this today</p>`));
  block.lastChild.appendChild(steps);
  if (today) block.lastChild.appendChild(el('p', 'today', `<span>Today</span> ${today}`));
  if (rememberList) {
    const rem = el('div', 'card remember', `<p class="card-label">Remember</p>`);
    const ul = el('ul', 'checks');
    for (const li of rememberList.querySelectorAll('li')) ul.appendChild(el('li', '', li.innerHTML));
    rem.appendChild(ul);
    block.appendChild(rem);
  }
  if (say) block.appendChild(el('div', 'card say', `<p class="card-label">Say this aloud</p><p class="say-text">${say}</p>`));
  let banner = h2.previousElementSibling;
  while (banner && !banner.classList.contains('day-banner')) banner = banner.previousElementSibling;
  const key = banner?.dataset.date;
  if (share) {
    const card = el('div', 'card share', `<p class="card-label">Share</p><p>${share}</p>`);
    if (key) {
      const link = `${SITE}/daily/${key}`;
      card.appendChild(
        el(
          'div',
          'share-buttons',
          `<a class="share-btn wa" href="https://wa.me/?text=${encodeURIComponent(shareText(banner.dataset.title, link))}">🟢 Share on WhatsApp</a><a class="share-btn page" href="${link}?share=1">🔗 Share this teaching</a>`,
        ),
      );
      card.appendChild(el('p', 'share-note', 'Facebook, Instagram, Telegram, X and more are on the teaching\'s page. Sharing needs an internet connection.'));
    }
    block.appendChild(card);
  }
  if (source) block.appendChild(el('p', 'source', `📖 ${source}`));
  for (const q of parts) q.remove();
  h2.replaceWith(block);
}

// 6. The five questions: a banner, then one card per question with lettered answers, then the note about the Digital Home.
for (const h2 of [...body.querySelectorAll('h2')]) {
  if (!/^FIVE QUESTIONS/.test(textOf(h2))) continue;
  const block = el('section', 'questions', `<div class="q-banner">Five questions</div>`);
  let n = h2.nextElementSibling;
  let card = null;
  let note = null;
  const used = [];
  while (n && n.tagName === 'P') {
    const label = firstStrong(n);
    const qm = /^(\d+)\.\s*(.*)$/.exec(label);
    const om = /^☐\s*([A-C])\.\s*(.*)$/.exec(textOf(n));
    if (qm) {
      card = el('div', 'q-card', `<p class="q-text"><span class="q-n">${qm[1]}</span>${qm[2]}</p><div class="q-options"></div>`);
      block.appendChild(card);
    } else if (om && card) {
      card.querySelector('.q-options').appendChild(el('p', 'q-option', `<span class="q-letter">${om[1]}</span><span>${n.innerHTML.replace(/^☐\s*[A-C]\.\s*/, '')}</span>`));
    } else if (n.firstElementChild && n.firstElementChild.tagName === 'EM' && textOf(n) === textOf(n.firstElementChild)) {
      note = n.innerHTML;
    } else break;
    used.push(n);
    n = n.nextElementSibling;
  }
  if (note !== null || block.querySelector('.q-card')) block.appendChild(el('div', 'home-note', `<p class="home-title">📱 The God Nation Digital Home</p><p>${HOME_DAY}</p>`));
  for (const u of used) u.remove();
  h2.replaceWith(block);
}

// 7. A prayer or a declaration written all in italics, inside the teaching: a soft card.
for (const p of [...body.querySelectorAll('p')]) {
  if (p.closest('.practice, .questions, .cover, .rights')) continue;
  const only = p.children.length === 1 && p.firstElementChild.tagName === 'EM' && textOf(p) === textOf(p.firstElementChild);
  if (only && textOf(p).length > 60) p.classList.add('prayer');
}

const css = fs.readFileSync(path.join(__dirname, 'phone-book.css'), 'utf8');
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${css}</style></head><body>${body.innerHTML}</body></html>`;
fs.writeFileSync(output.replace(/\.pdf$/, '.html'), html);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  const bodyPdf = cover ? output.replace(/\.pdf$/, '.body.pdf') : output;
  await page.pdf({
    path: bodyPdf,
    width: '108mm',
    height: '192mm',
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate:
      '<div style="width:100%;font-family:Carlito,sans-serif;font-size:7pt;color:#8a94a6;display:flex;justify-content:space-between;padding:0 8mm;"><span style="letter-spacing:0.12em;">DOMINION CLINIC</span><span class="pageNumber"></span></div>',
    margin: { top: '9mm', bottom: '11mm', left: '8mm', right: '8mm' },
  });
  if (cover) {
    const coverPdf = output.replace(/\.pdf$/, '.cover.pdf');
    const img = `data:image/jpeg;base64,${fs.readFileSync(cover).toString('base64')}`;
    const coverPage = await browser.newPage();
    await coverPage.setContent(`<!doctype html><html><head><style>@page{margin:0}html,body{margin:0;height:100%;background:#0b1a45}body{display:flex;align-items:center;justify-content:center}img{width:100%;height:100%;object-fit:contain;display:block}</style></head><body><img src="${img}"/></body></html>`, { waitUntil: 'load' });
    await coverPage.pdf({ path: coverPdf, width: '108mm', height: '192mm', printBackground: true, margin: { top: 0, bottom: 0, left: 0, right: 0 } });
    execFileSync('pdfunite', [coverPdf, bodyPdf, output]);
    fs.unlinkSync(coverPdf);
    fs.unlinkSync(bodyPdf);
  }
  await browser.close();
  console.log('written', output);
})();
