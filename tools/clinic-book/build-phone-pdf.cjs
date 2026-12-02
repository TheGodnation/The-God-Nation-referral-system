#!/usr/bin/env node
// Builds the phone edition of a Dominion Clinic month's book: small pages, large clear text, one column, so it reads like the
// Leadership Academy books on a phone (about four phone pages to one normal page) — no zooming, no scrolling sideways.
//
//   node tools/clinic-book/build-phone-pdf.cjs <book.docx> <out.pdf> [cover.jpg]
//
// With a cover picture, it becomes the first page (the whole page, never stretched; the rest of the page in the cover's navy).
// Needs pandoc (Word -> HTML), the pre-installed Playwright Chromium (HTML -> PDF) and pdfunite (to put the cover first).
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const [, , input, output, cover] = process.argv;
if (!input || !output) {
  console.error('usage: build-phone-pdf.cjs <book.docx> <out.pdf>');
  process.exit(1);
}

let body = execFileSync('pandoc', [input, '-t', 'html', '--wrap=none'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// 1. The title page: everything before "Contents".
const contentsAt = body.indexOf('<h1 id="contents"');
const front = body.slice(0, contentsAt);
body = body.slice(contentsAt);
const paras = [...front.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => m[1]);
const plain = (s) => s.replace(/<[^>]+>/g, '').trim();
const find = (re) => paras.find((p) => re.test(plain(p))) ?? '';
const titlePage = `
<section class="cover">
  <p class="brand">THE GOD NATION</p>
  <div class="rule"></div>
  <h1 class="cover-title">Dominion<br/>Clinic</h1>
  <p class="cover-month">${plain(find(/^Month \d+/))}</p>
  <p class="cover-sub">${plain(find(/^You Were|^[A-Z].*Rule/)) || plain(paras[3] ?? '')}</p>
  <div class="rule"></div>
  <p class="cover-dates">${plain(find(/daily teachings/))}<br/>${plain(find(/^\d+ to \d+/))}</p>
  <p class="cover-author">${plain(find(/^Evangelist/))}</p>
  <p class="cover-pub">${plain(find(/Media Ministry$/))}<br/>${plain(find(/Cameroon$/))}</p>
</section>
<section class="rights">
  ${paras.filter((p) => /©|reserved|Published by|Scripture quotations|taught daily/.test(plain(p))).map((p) => `<p>${p}</p>`).join('\n')}
</section>`;

// 2. Each day starts on a new page with its own header: "DAY 1" and the date above the title.
body = body.replace(/<p><strong>DAY (\d+)<\/strong>\s*([^<]*)<\/p>\s*<h1([^>]*)>/g, (_, n, date, attrs) => `<div class="day-head"><span class="day-no">DAY ${n}</span><span class="day-date">${date.trim()}</span></div>\n<h1 class="day-title"${attrs}>`);
// Sections that are not days (Contents, A Word From the Author...) also start on a new page.
body = body.replace(/<h1(?![^>]*class=)/g, '<h1 class="part"');
// The day's questions: options as tidy rows.
body = body.replace(/<blockquote>/g, '<div class="options">').replace(/<\/blockquote>/g, '</div>');
// A question never sits at the bottom of one page with its answers on the next.
body = body.replace(/(<p><strong>\d+\.(?:(?!<\/p>)[\s\S])*?<\/strong><\/p>\s*<div class="options">[\s\S]*?<\/div>)/g, '<div class="q">$1</div>');
// The contents: "Day N Title" then the date.
body = body.replace(/<p><strong>Day (\d+) ([^<]*)<\/strong><br \/>\s*([^<]*)<\/p>/g, (_, n, t, d) => `<p class="toc"><span class="toc-n">${n}</span><span class="toc-t">${t.replace(/\s+/g, ' ')}<em>${d.trim()}</em></span></p>`);

const css = fs.readFileSync(path.join(__dirname, 'phone-book.css'), 'utf8');
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${css}</style></head><body>${titlePage}${body}</body></html>`;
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
    footerTemplate: '<div style="width:100%;font-family:Carlito,sans-serif;font-size:7.5pt;color:#8a94a6;text-align:center;"><span class="pageNumber"></span></div>',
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
