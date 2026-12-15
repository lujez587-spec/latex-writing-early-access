import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const src = new URL('./src/', import.meta.url);
const dist = new URL('./dist/', import.meta.url);
const articlePath = 'overleaf-alternatives/';
// Small enough to send in the document, avoiding a render-blocking round trip.
const coast = await readFile(new URL('assets/coast.svg', src), 'utf8');
// Reference the same SVG on both layouts without another request, even on mobile.
const svg = encodeURIComponent(coast).replaceAll('%20', ' ').replaceAll('%2C', ',').replaceAll('%3D', '=');
const styles = ':root{--coast:url("data:image/svg+xml,' + svg + '")}\n' +
  (await readFile(new URL('assets/site.css', src), 'utf8')).replaceAll('url("./coast.svg")', 'var(--coast)');

const faqs = [
  {
    question: 'Can I use PaperHarbor today?',
    answer: 'The editor is still in development. You can review our open-source deployment kit on GitHub. It is undergoing isolated tests before we invite teams.',
  },
  {
    question: 'Will self-hosting stay free?',
    answer: 'Yes. The self-hosted software will remain free and open source, with no plan-based collaborator limit. You cover the cost of your infrastructure. Hosting and deployment support are optional.',
  },
  {
    question: 'Which software would the self-hosted edition use?',
    answer: 'Our test installation runs Ayakaleaf Pro, an independent AGPL-3.0 project based on Overleaf Community Edition. We have compiled sample papers in isolated containers. Git and tracked changes still need end-to-end testing.',
  },
  {
    question: 'What does the self-hosted license require?',
    answer: 'Under AGPL-3.0 section 13, a modified network-accessible version must prominently offer its remote users the corresponding source for that version at no charge. Separate obligations apply when you distribute covered software.',
  },
  {
    question: 'Where would my data be stored?',
    answer: 'Self-hosted projects would be stored on infrastructure you manage. We have yet to confirm locations for managed hosting. The proposed Private edition would use a dedicated database, with deployment location and backup arrangements to be agreed with each organization.',
  },
  {
    question: 'How much will PaperHarbor cost?',
    answer: 'The current estimates are free software for self-hosting, a free managed plan, $6–8 per month for Solo, $12 per person per month for Team, and €500–1,500 per year for Private. Plans and prices are provisional.',
  },
  {
    question: 'How is this related to Overleaf Server Pro?',
    answer: 'Overleaf sells Server Pro by quote. Our proposed private deployments would cost €500–1,500 per year. Compare a current quote for your lab, including support and hardware, before deciding.',
  },
];

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function httpsUrl(name) {
  const value = process.env[name];
  if (!value) return null;

  try {
    if (/[\s<>"'\\`]/u.test(value)) throw new Error();
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
    return url;
  } catch {
    throw new Error(`${name} must be an absolute HTTPS URL with no credentials or spaces.`);
  }
}

function originUrl(name) {
  const url = httpsUrl(name);
  if (url && (url.pathname !== '/' || url.search || url.hash)) {
    throw new Error(`${name} must be an HTTPS origin, with no path, query, or fragment.`);
  }
  return url?.origin;
}

function formspreeEndpoint() {
  const url = httpsUrl('FORMSPREE_ENDPOINT');
  if (url && (url.origin !== 'https://formspree.io' ||
    !/^\/f\/[a-z0-9]+$/i.test(url.pathname) || url.search || url.hash)) {
    throw new Error('FORMSPREE_ENDPOINT must look like https://formspree.io/f/yourFormId.');
  }
  return url?.href;
}

function analyticsTag() {
  const script = httpsUrl('UMAMI_SCRIPT_URL');
  const id = process.env.UMAMI_WEBSITE_ID;
  const host = originUrl('UMAMI_HOST_URL');
  if (!script && !id && !host) return '';

  if (!script || script.pathname === '/' || script.hash ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id ?? '')) {
    throw new Error('Umami requires UMAMI_SCRIPT_URL and a UUID in UMAMI_WEBSITE_ID.');
  }
  const override = host ? ` data-host-url="${escapeHtml(host)}"` : '';
  return `<script defer id="umami-tracker" data-exclude-search="true" data-exclude-hash="true" data-before-send="cleanAnalytics" src="${escapeHtml(script.href)}" data-website-id="${escapeHtml(id)}"${override}></script>`;
}

function faqMarkup() {
  return faqs.map(({ question, answer }) =>
    `<details><summary>${escapeHtml(question)}</summary><p>${escapeHtml(answer)}</p></details>`,
  ).join('\n          ');
}

function faqSchema() {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };
  return `<script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>`;
}

function primaryCta(isArticle, nav = false) {
  const destination = (isArticle ? '../' : '') + (form ? '#waitlist' : '#pricing');
  const attr = form ? '' : ` data-pricing-nav="${nav ? 'header' : 'hero'}"`;
  return `<a class="button${nav ? ' header-cta' : ''}" href="${destination}"${attr}>${form ? 'Join the waitlist' : 'Explore plans'} <span aria-hidden="true">→</span></a>`;
}

const repository = 'https://github.com/lujez587-spec/latex-writing-early-access';
const gitMark = '<svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .8a11.4 11.4 0 0 0-3.61 22.22c.57.11.78-.24.78-.55v-2.13c-3.17.69-3.84-1.35-3.84-1.35-.52-1.32-1.27-1.67-1.27-1.67-1.04-.71.08-.7.08-.7 1.14.08 1.75 1.18 1.75 1.18 1.02 1.75 2.68 1.25 3.34.96.11-.74.4-1.25.73-1.53-2.53-.29-5.19-1.27-5.19-5.64 0-1.25.45-2.27 1.18-3.07-.13-.29-.52-1.45.1-3.02 0 0 .96-.31 3.14 1.17a10.81 10.81 0 0 1 5.72 0c2.18-1.48 3.13-1.17 3.13-1.17.63 1.57.24 2.73.12 3.02.73.8 1.17 1.82 1.17 3.07 0 4.38-2.67 5.35-5.21 5.63.41.36.78 1.05.78 2.12v3.13c0 .31.2.66.78.55A11.4 11.4 0 0 0 12 .8Z"/></svg>';
function brand(prefix) {
  return `<a class="brand" href="${prefix}" aria-label="PaperHarbor home"><img src="${prefix}assets/mark.svg" width="39" height="36" alt="">PaperHarbor</a>`;
}

function header(prefix, isArticle) {
  const home = isArticle ? '../' : '';
  const article = isArticle ? './' : `./${articlePath}`;
  return `<header class="site-header">
    <div class="wrap header-inner">
      ${brand(prefix)}
      <button class="menu-toggle" type="button" aria-label="Toggle navigation" aria-controls="navigation" aria-expanded="false"><span></span><span></span></button>
      <nav class="site-nav" id="navigation" aria-label="Main">
        <a href="${home}#approach">Hosting</a>
        <a href="${home}#compare">Compare</a>
        <a href="${home}#pricing" data-pricing-nav="header">Pricing</a>
        <a href="${article}"${isArticle ? ' aria-current="page"' : ''}>2026 guide</a>
        <a href="${home}#faq">FAQ</a>
        <a href="${repository}" class="git-link">${gitMark} GitHub</a>
      </nav>
      ${primaryCta(isArticle, true)}
    </div>
  </header>`;
}

function footer(prefix) {
  return `<footer class="site-footer">
    <div class="wrap">
      <div class="footer-main">
        <div class="footer-brand">${brand(prefix || './')}<p>Collaborative LaTeX writing, powered by the open-source community.</p></div>
        <nav aria-label="PaperHarbor">
          <strong>PaperHarbor</strong>
          <a href="${prefix}#approach">Hosting options</a>
          <a href="${prefix}#pricing" data-pricing-nav="footer">Proposed pricing</a>
          ${form ? `<a href="${prefix}#waitlist">Join the waitlist</a>` : ''}
        </nav>
        <nav aria-label="Resources">
          <strong>Resources</strong>
          <a href="${prefix}#compare">Compare plans</a>
          <a href="${prefix || './'}${articlePath}">2026 editor guide</a>
          <a href="${prefix}#faq">Common questions</a>
        </nav>
        <nav aria-label="Open source">
          <strong>Open source</strong>
          <a href="${repository}">Deployment kit ↗</a>
          <a href="${repository}/blob/main/LICENSE">AGPL-3.0 license ↗</a>
          <a href="https://github.com/ayaka-notes/ayakaleaf-pro">Ayakaleaf Pro ↗</a>
        </nav>
      </div>
      <div class="footer-bottom"><span>© 2026 PaperHarbor</span><span>PaperHarbor is independent of Overleaf and Ayakaleaf. Both our code and Ayakaleaf Pro use AGPL-3.0.</span></div>
    </div>
  </footer>`;
}

// All examples are static, reviewed source files. No user input is compiled.
function wavePlot() {
  function plot(phase, height) {
    return Array.from({ length: 121 }, (_, i) =>
      (i ? 'L' : 'M') + (20 + 2.5 * i) + ',' + (59 - height * Math.sin(Math.PI * (i / 30 + phase))).toFixed(1)
    ).join('');
  }
  return `<svg class="plot" role="img" aria-label="Two sinusoidal waves across six time units" viewBox="0 0 337 133">
    <path d="M20 14H320M20 59H320M20 104H320M70 5V113M120 5V113M170 5V113M220 5V113M270 5V113" stroke="#d0d7e4"/>
    <path d="M20 5H320V113H20Z" fill="none" stroke="#566679"/>
    <g font-family="Times New Roman,serif" font-size="11" text-anchor="middle">
      <text x="9" y="18">1</text><text x="9" y="62">0</text><text x="9" y="107">−1</text>
      ${Array.from({ length: 7 }, (_, i) => `<text x="${20 + i*50}" y="127">${i}</text>`).join('')}
    </g>
    <path d="${plot(0, 45)}" fill="none" stroke="#1d5ae6" stroke-width="2.6"/>
    <path d="${plot(1 / 3, 27)}" fill="none" stroke="#009588" stroke-width="2.6"/>
  </svg><div class="paper-caption">Figure 1. Two waves with different amplitudes and phases.</div>`;
}

async function demoMarkup() {
  const examples = [
    ['waves', 'Wave motion', 'A surface wave travels across a channel. At a fixed point, the water level varies with time as',
      '<i>h</i>(<i>t</i>) = <i>A</i> sin(<i>ωt</i> + <i>φ</i>).', wavePlot()],
    ['tides', 'Tide heights', 'These illustrative readings describe one tidal cycle. The tidal range is the difference between high and low water.',
      '<i>R</i> = <i>h</i><sub>max</sub> − <i>h</i><sub>min</sub> = 1.8 m',
      '<table><thead><tr><th>Time</th><th>Height (m)</th><th>Stage</th></tr></thead><tbody><tr><td>06:00</td><td>0.3</td><td>Low</td></tr><tr><td>09:00</td><td>1.2</td><td>Rising</td></tr><tr><td>12:00</td><td>2.1</td><td>High</td></tr><tr><td>15:00</td><td>1.2</td><td>Falling</td></tr><tr><td>18:00</td><td>0.3</td><td>Low</td></tr></tbody></table><div class="paper-caption">Table 1. Sample water levels at three-hour intervals.</div>'],
    ['depth', 'Echo sounding', 'A pulse travels from a ship to the sea floor and back again. For sound speed <i>c</i> and return time <i>t</i>, the depth is',
      '<i>d</i> = <span class="frac"><i>c t</i><span>2</span></span>.',
      '<b>2 &nbsp; Worked example</b><p>Assume a constant sound speed and a round-trip travel time of 40 milliseconds.</p><div class="math"><i>c</i> = 1500 m/s<br><i>t</i> = 0.040 s<br><i>d</i> = <span class="frac"><span>1500 × 0.040</span><span>2</span></span> = 30 m.</div>'],
  ];
  const pages = await Promise.all(examples.map(async ([file, section, body, equation, detail], i) => {
    const source = await readFile(new URL('assets/' + file + '.tex', src), 'utf8');
    const title = source.match(/\\title\{([^}]+)\}/)[1];
    const lines = source.trimEnd().split('\n').map(line => {
      const html = escapeHtml(line).replace(/(\\[a-z]+)|(\{[^{}]*?\})/gi, (match, cmd) =>
        cmd ? '<span>' + cmd + '</span>' : '<i>' + match + '</i>');
      return '<div' + (line.startsWith('\\title{') ? ' class="title-line"' : '') + '>' + (html || '<br>') + '</div>';
    });
    return `<div class="workspace" data-file="${file}"${i ? ' hidden' : ''}>
      <div class="source-pane">
        <div class="pane-label"><span>LaTeX source</span><button type="button" class="copy-source" aria-label="Copy ${file}.tex"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V3H3V15H5"/></svg><span aria-live="polite">Copy</span></button></div>
        <div tabindex="0" role="region" aria-label="${file}.tex example source" class="code">${lines.join('')}</div>
      </div>
      <div class="output-pane">
        <div class="pane-label">Typeset preview <span>1 / 1</span></div>
        <div class="sheet" aria-label="Illustration of the typeset document">
          <div class="paper-title">${escapeHtml(title)}</div>
          <div class="paper-author">Coastal Dynamics Notes</div>
          <b>1 &nbsp; ${section}</b><p>${body}</p><div class="math">${equation}</div>${detail}
        </div>
      </div>
    </div>`;
  }));
  return `<figure class="demo" aria-label="Interactive LaTeX examples" data-view="preview">
    <div class="demo-head">
      <img src="./assets/mark.svg" width="24" height="22" alt="">
      <strong>Coastal Dynamics</strong><span class="sample-note">Sample project</span>
      <a href="./assets/waves.tex" class="download-source" download aria-label="Download .tex source for the current sample">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3V15M7 10L12 15 17 10M4 15V20H20V15"/></svg><span><span class="download-word">Download </span>.tex</span></a>
      <a href="./assets/waves.pdf" class="download-source download-pdf" download aria-label="Download the compiled PDF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3V15M7 10L12 15 17 10M4 15V20H20V15"/></svg><span>PDF</span></a>
      <button class="expand" type="button" aria-label="Expand sample" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15"/></svg></button>
    </div>
    <div class="demo-body">
      <div class="file-list" role="group" aria-label="Choose a LaTeX sample">
        <span>Examples</span>
        ${examples.map(([file], i) => `<button type="button" data-sample="${file}" aria-pressed="${!i}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3H14L19 8V21H5ZM14 3V8H19M9 12H15M9 16H14"/></svg>${file}.tex</button>`).join('')}
      </div>
      <div class="pane-switch" role="group" aria-label="Viewing mode"><button type="button" data-mode="source" aria-pressed="false">Source</button><button type="button" data-mode="preview" aria-pressed="true">Preview</button></div>
      ${pages.join('')}
    </div>
    <figcaption>Illustrative preview. Download the source and its compiled PDF to compare them side by side.</figcaption>
  </figure>`;
}

function checkout(name) {
  const url = httpsUrl('PAYMENT_LINK_' + name);
  if (!url) return null;
  if (url.origin !== 'https://buy.stripe.com' || !/^\/(?:test_)?[A-Za-z0-9]+$/.test(url.pathname) || url.search || url.hash) {
    throw new Error('Use a direct buy.stripe.com Payment Link without tracking parameters.');
  }
  const mode = url.pathname.startsWith('/test_') ? 'test' : 'live';
  if (process.env.CHECKOUT_MODE !== mode) throw new Error('Expected CHECKOUT_MODE=' + mode);
  return url;
}

function planCta(key, label) {
  const classes = key === 'solo' ? 'button plan-button' : 'button button-outline plan-button';
  const link = links[key];
  if (link) {
    const button = key === 'hosted-free' ? 'Free registration' : 'Early-bird offer';
    const test = process.env.CHECKOUT_MODE === 'test' ? 'Test · ' : '';
    return `<a class="${classes}" href="${escapeHtml(link.href)}" data-price="${key}" data-payment="${key}" target="_blank" rel="noopener noreferrer">${test}${button} <span aria-hidden="true">↗</span></a>`;
  }
  if (!form) return '<span class="plan-button">Coming soon</span>';
  return `<a class="${classes}" href="#waitlist" data-price="${key}">${label} <span aria-hidden="true">→</span></a>`;
}

async function page(filename, prefix, pageUrl, values = {}) {
  const template = await readFile(new URL(filename, src), 'utf8');
  const url = escapeHtml(pageUrl ?? '');
  const tokens = {
    SITE_STYLE: '<style>' + styles.replaceAll('url("./', 'url("' + prefix + 'assets/') + '</style>',
    HEADER: header(prefix, filename === 'article.html'),
    FOOTER: footer(filename === 'article.html' ? prefix : ''),
    PAGE_URL: url ? `<link rel="canonical" href="${url}">\n  <meta property="og:url" content="${url}">` : '',
    UMAMI_SCRIPT: [verification, metrics, analytics].filter(Boolean).join('\n  '),
    WAITLIST_CTA: primaryCta(filename === 'article.html'),
    ARTICLE_INVITE: form ? 'Tell us which plan fits your lab and get an update when testing opens.' : 'Compare proposed managed and self-hosted plans for your lab.',
    ...values,
  };
  return template.replace(/{{([A-Z_]+)}}/g, (placeholder, name) => {
    if (!Object.hasOwn(tokens, name)) throw new Error(`Unrecognized template token ${placeholder}`);
    return tokens[name];
  });
}

const siteOrigin = originUrl('SITE_URL');
const formspree = formspreeEndpoint();
const nativeList = !formspree && process.env.CF_WAITLIST === '1';
const form = formspree || (nativeList ? '/api/waitlist' : '');
const analytics = analyticsTag();
const google = process.env.GOOGLE_SITE_VERIFICATION;
if (google && !/^[a-zA-Z0-9_-]{20,100}$/.test(google)) throw new Error('Invalid Google verification tag.');
const verification = google ? `<meta name="google-site-verification" content="${google}">` : '';
const metrics = process.env.CF_EVENTS === '1' ? '<meta name="event-endpoint" content="/api/event">' : '';
const links = { 'hosted-free': checkout('FREE'), solo: checkout('SOLO'), team: checkout('TEAM') };
const checkouts = Object.keys(links).filter(key => links[key]);
const terms = httpsUrl('EARLY_ACCESS_TERMS');
if ((links.solo || links.team) && !terms) throw new Error('Provide EARLY_ACCESS_TERMS for the one-time offer, delivery, contact and refunds.');
const offer = terms && (links.solo || links.team)
  ? `Early-bird payments are one-time purchases. <a href="${escapeHtml(terms.href)}">Read the offer, delivery date and refund terms</a> before paying.`
  : 'No payment is required. The prices above are estimates.';

const homeUrl = siteOrigin ? `${siteOrigin}/` : undefined;
const articleUrl = homeUrl ? `${homeUrl}${articlePath}` : undefined;
const home = await page('index.html', './', homeUrl, {
  DEMO: await demoMarkup(),
  FAQ_LIST: faqMarkup(),
  FAQ_SCHEMA: faqSchema(),
  SELF_CTA: planCta('self-hosted', 'Get kit updates'),
  FREE_CTA: planCta('hosted-free', 'Join Free waitlist'),
  SOLO_CTA: planCta('solo', 'Join Solo waitlist'),
  TEAM_CTA: planCta('team', 'Join Team waitlist'),
  PRIVATE_CTA: planCta('private', 'Contact our team'),
  PAYMENT_STATUS: `<p class="payment-status">${offer} ${form ? '' : 'The waitlist and private inquiries are closed.'}</p>`,
  WAITLIST_INTRO: form
    ? 'Choose a plan to hear when testing opens, or select Private to discuss deployment at your lab. No manuscript or payment details needed.'
    : 'Sign-ups are closed. You can compare the proposed plans above.',
  WAITLIST_ACTION: form ? `action="${escapeHtml(form)}"` : '',
  WAITLIST_DISABLED: form ? '' : 'disabled',
  WAITLIST_MESSAGE: form ? '' : 'Waitlist sign-ups will open once the form is connected.',
  WAITLIST_PRIVACY: nativeList
    ? '<p class="privacy">We store your email, plan and sign-up source privately on Cloudflare for beta updates or a reply to your inquiry. Reply to any update to opt out. <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare privacy policy</a></p>'
    : form
    ? '<p class="privacy">By submitting, you agree to receive project updates or a reply to your inquiry. Formspree processes your email, plan and sign-up source. Reply to any update to opt out. <a href="https://formspree.io/legal/privacy-policy/">Formspree privacy policy</a></p>'
    : '',
});
const article = await page('article.html', '../', articleUrl);

await mkdir(new URL(articlePath, dist), { recursive: true });
await Promise.all([
  metrics || nativeList ? writeFile(new URL('_routes.json', dist), JSON.stringify({ version: 1, include: [metrics && '/api/event', nativeList && '/api/waitlist'].filter(Boolean), exclude: [] })) : rm(new URL('_routes.json', dist), { force: true }),
  cp(new URL('assets/', src), new URL('assets/', dist), { recursive: true }),
  writeFile(new URL('index.html', dist), home),
  writeFile(new URL(`${articlePath}index.html`, dist), article),
  writeFile(new URL('robots.txt', dist), `User-agent: *\nAllow: /\n${homeUrl ? `Sitemap: ${homeUrl}sitemap.xml\n` : ''}`),
  homeUrl
    ? writeFile(new URL('sitemap.xml', dist), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${escapeHtml(homeUrl)}</loc></url><url><loc>${escapeHtml(articleUrl)}</loc></url></urlset>\n`)
    : rm(new URL('sitemap.xml', dist), { force: true }),
]);
console.log('Built PaperHarbor home and guide in dist/.');
console.log(`Waitlist: ${form ? 'configured' : 'disabled'}. Cloudflare events: ${!!metrics}. Umami: ${!!analytics}. Checkout links: ${checkouts.length}.`);
if (process.argv.includes('--pages')) {
  const db = process.env.METRICS_DB_ID;
  if (!siteOrigin || !metrics || !/^[a-f0-9-]{36}$/.test(db || '')) throw new Error('Configure SITE_URL, CF_EVENTS and METRICS_DB_ID.');
  const config = {
    name: 'latex-writing-early-access',
    pages_build_output_dir: './dist',
    compatibility_date: '2026-06-01',
    d1_databases: [{ binding: 'METRICS', database_name: 'paperharbor-events', database_id: db }],
    vars: { SITE_ORIGIN: siteOrigin, SIGNUPS: form ? 'open' : 'closed', CHECKOUT_PLANS: checkouts.join(',') }
  };
  if (nativeList) {
    const list = process.env.WAITLIST_DB_ID;
    if (!/^[a-f0-9-]{36}$/.test(list || '') || list === db) throw new Error('Configure a separate WAITLIST_DB_ID.');
    config.d1_databases.push({ binding: 'LIST', database_name: 'paperharbor-waitlist', database_id: list });
  }
  await writeFile(new URL('./wrangler.json', import.meta.url), JSON.stringify(config, null, 2));
}
