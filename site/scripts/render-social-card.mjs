import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Run with Node and Playwright installed. To use an existing Chrome or
// Playwright installation, set PAPERHARBOR_CHROME or PAPERHARBOR_PLAYWRIGHT.
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PAPERHARBOR_PLAYWRIGHT || 'playwright');
const assets = new URL('../src/assets/', import.meta.url);

async function inlineAsset(file, type) {
  const bytes = await readFile(new URL(file, assets));
  return `data:${type};base64,${bytes.toString('base64')}`;
}

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

const [coast, mark, dmSans, newsreader, pageImage, source] = await Promise.all([
  inlineAsset('coast.svg', 'image/svg+xml'),
  inlineAsset('mark.svg', 'image/svg+xml'),
  inlineAsset('dm-sans-latin.woff2', 'font/woff2'),
  inlineAsset('newsreader-latin.woff2', 'font/woff2'),
  inlineAsset('tides-page.webp', 'image/webp'),
  readFile(new URL('tides.tex', assets), 'utf8'),
]);

const sourceLines = source.split('\n').slice(0, 9).map((line) => {
  const highlighted = escapeHtml(line).replace(/(\\[a-z]+)|(\{[^{}]*\})/gi, (token, command) =>
    command ? `<b>${token}</b>` : `<i>${token}</i>`,
  );
  return `<div>${highlighted || '<br>'}</div>`;
}).join('');

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>PaperHarbor share card</title>
  <style>
    @font-face { font-family: DM; src: url('${dmSans}'); font-weight: 100 900; }
    @font-face { font-family: Newsreader; src: url('${newsreader}'); font-weight: 520; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: DM, sans-serif; color: #102950; }
    main {
      width: 1200px;
      height: 630px;
      position: relative;
      isolation: isolate;
      overflow: hidden;
      background: linear-gradient(168deg, #fcfdff, #f4f9ff 49%, #e6f1ff 80%, #edf5ff);
    }
    .coast {
      position: absolute;
      inset: 41px 0 auto;
      width: 100%;
      height: 499px;
      object-fit: fill;
      z-index: -1;
      mask-image: linear-gradient(90deg, #0003, #0000 25%, #0000 45%, #000b 72%, #000 86%);
    }
    .brand {
      position: absolute;
      top: 59px;
      left: 65px;
      display: flex;
      align-items: center;
      gap: 12px;
      color: #0e2143;
      font-size: 35px;
      font-weight: 750;
      letter-spacing: -.055em;
    }
    .copy { position: absolute; top: 186px; left: 66px; }
    h1 {
      margin: 0;
      color: #102950;
      font: 520 70px/1.01 Newsreader, Georgia, serif;
      letter-spacing: -.046em;
    }
    h1 span { display: block; }
    h1 .accent { color: #1550cc; }
    .copy p { margin: 28px 0 0; color: #31496d; font-size: 24px; font-weight: 530; }
    .demo {
      position: absolute;
      top: 270px;
      right: 64px;
      width: 511px;
      margin: 0;
      overflow: hidden;
      border: 1px solid #bacfe9;
      border-radius: 16px;
      background: white;
      box-shadow: 0 22px 38px -18px #12387347, 0 0 0 5px #ffffffa6;
    }
    .demo figcaption {
      height: 50px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 0 16px;
      background: #102950;
      color: white;
      font-size: 18px;
      font-weight: 650;
    }
    .filename { margin-left: auto; color: #d1e4ff; font-size: 15px; font-weight: 550; }
    .workspace { display: grid; grid-template-columns: 49% 51%; height: 222px; }
    .workspace section { min-width: 0; overflow: hidden; }
    .workspace h2 {
      color: #31496d;
      margin: 0;
      padding: 9px 14px;
      font-size: 16px;
      font-weight: 700;
      line-height: 23px;
      border-bottom: 1px solid #dce6f3;
      background: #f7faff;
    }
    .code {
      font: 12px/1.52 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
      padding: 10px 0;
      counter-reset: line;
    }
    .code div {
      padding: 0 5px 0 35px;
      position: relative;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .code div::before {
      counter-increment: line;
      content: counter(line);
      color: #647c9a;
      position: absolute;
      left: 13px;
    }
    .code div:nth-child(3) { background: #eef4fe; }
    .code b { color: #6637a8; font-weight: 600; }
    .code i { color: #076357; font-style: normal; }
    .pdf { background: #e9f0fa; border-left: 1px solid #dce6f3; }
    .sheet {
      margin: 11px 14px 0;
      overflow: hidden;
      background: white;
      box-shadow: 0 2px 5px #10295029;
    }
    .sheet img { display: block; width: 143%; margin: -40px 0 0 -21.5%; }
  </style>
</head>
<body>
  <main>
    <img class="coast" src="${coast}" alt="">
    <div class="brand"><img src="${mark}" width="43" height="39" alt="">PaperHarbor</div>
    <div class="copy">
      <h1><span>Preview LaTeX</span> <span>without uploading</span> <span class="accent">your paper.</span></h1>
      <p>From .tex or ZIP to PDF in your browser.</p>
    </div>
    <figure class="demo">
      <figcaption><img src="${mark}" width="25" height="23" alt="">Template preview <span class="filename">tides.tex</span></figcaption>
      <div class="workspace">
        <section><h2>LaTeX source</h2><div class="code">${sourceLines}</div></section>
        <section class="pdf"><h2>PDF preview</h2><div class="sheet"><img src="${pageImage}" alt="A Tidal Record, a typeset PDF page"></div></section>
      </div>
    </figure>
  </main>
</body>
</html>`;

const browser = await chromium.launch({ executablePath: process.env.PAPERHARBOR_CHROME });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, offline: true });
  await page.setContent(html);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (img) => img.decode()));
  });
  const output = fileURLToPath(new URL('paperharbor-preview.png', assets));
  const screenshot = await page.screenshot({ path: output });
  console.log(`Saved ${output} (${screenshot.length.toLocaleString()} bytes)`);
} finally {
  await browser.close();
}
