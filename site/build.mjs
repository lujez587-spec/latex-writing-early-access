import {buildWriter} from './writer/build.mjs';
import { checkoutLinks, soloConfig } from './checkout.mjs';
import { buildPolicies } from './policies.mjs';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const src = new URL('./src/', import.meta.url);
const dist = new URL('./dist/', import.meta.url);
const articlePath = 'overleaf-alternatives/';
const pvuvSite = process.env.PVUV_SITE_ID || '';
if (pvuvSite && (!/^[A-Za-z0-9_-]{6,40}$/.test(pvuvSite) || !process.env.SITE_URL || process.env.CF_EVENTS !== '1')) {
  throw new Error('PVUV requires the public site ID, a canonical SITE_URL and CF_EVENTS=1.');
}
const usePVUV = !!pvuvSite && process.env.CHECKOUT_MODE !== 'test';
const siteOrigin = originUrl('SITE_URL');
const solo = soloConfig(process.env, siteOrigin);
const selling = solo?.mode === 'prod';
// Keep the hero glyphs and shared shoreline in the first response, once per page.
const [siteStyles, displayFont, motion, coast] = await Promise.all([
  readFile(new URL('assets/site.css', src), 'utf8'),
  readFile(new URL('assets/newsreader-hero.woff2', src)),
  readFile(new URL('motion.css', import.meta.url), 'utf8'),
  readFile(new URL('assets/coast.svg', src), 'utf8'),
]);
const styles = siteStyles
  .replace('url("./newsreader-hero.woff2")', `url("data:font/woff2;base64,${displayFont.toString('base64')}")`)
  .replace('url("./coast.svg")', `url("data:image/svg+xml,${encodeURIComponent(coast)}")`);

const faqs = [
  {
    question: 'How do I test Overleaf alternatives for private drafts?',
    answer: 'Try a paper you know well. Check where the source is stored and compare the figures, equations and page breaks with your existing PDF. In PaperHarbor you can preview a .tex file or small project ZIP locally before signing up. Some packages and complex projects may need a full TeX installation.',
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
    answer: 'Your current browser compiles and saves your papers. Before switching devices or clearing site data, go to My papers → Backups and download a copy. Cloudflare stores your account email and password verifier. Postmark delivers verification and password reset codes. Self-hosted papers would stay on your own infrastructure.',
  },
  ...(process.env.CF_EVENTS==='1' ? [{
    question: 'What does PaperHarbor measure?',
    id: 'measurement',
    answer: 'We count visits, edits, PDF results, plan choices and optional feedback. Visit codes expire after 30 minutes of inactivity. We clear activity older than 35 days on later visits. ' +
      'We remember the first referral site for up to 28 days and keep its name with new accounts to count sign-ups and first payments. ' +
      (selling ? 'We also count Solo views and first payments by upgrade entry. ' : '') +
      (usePVUV ? 'PVUV.ai receives selected activity with short-lived random IDs, device category and traffic source. It sees your IP address and browser information. We set no PVUV tracking cookies. ' : '') +
      'We keep your paper, filename, email and compiler log out of these events. We skip them when you enable Do Not Track or Global Privacy Control. Contact requests are separate.',
  }] : []),
  {
    question: 'What does Solo back up?',
    answer: (selling ? '' : 'Solo is in testing. ') + 'You choose whether to back up your papers. Your browser encrypts the source files and attachments together before sending them to Cloudflare storage. Each backup can hold up to 16 MiB for the entire library. The five most recent backups are kept. Save your backup key separately. PaperHarbor cannot recover it if you lose it.',
  },
  {
    question: 'Can I restore one paper on another device?',
    answer: 'With Solo, sign in and open My papers → Backups → Cloud backup. Unlock with your backup key and choose the papers to restore. Different versions are added as separate copies. The free editor still lets you download and restore a local backup file.',
  },
  {
    question: 'Does Solo include collaboration yet?',
    answer: 'No. Solo covers personal encrypted backups and recovery. Live collaboration, shared editing and tracked changes are still planned.',
  },
  {
    question: 'How much does PaperHarbor cost?',
    answer: 'You can start writing today with a free account. No card or waitlist is required. Solo adds encrypted cloud backups for US$7 per month. A subscription renews monthly until you cancel in Backups → Cloud backup → Manage subscription. You keep access through the paid period. Requesting an email notification is free.',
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
  return faqs.map(({ question, answer, id }) =>
    `<details${id ? ' id="'+id+'"' : ''}><summary>${escapeHtml(question)}</summary><p>${escapeHtml(answer)}</p></details>`,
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

const repository = 'https://github.com/lujez587-spec/latex-writing-early-access';
function brand(prefix) {
  return `<a class="brand" href="${prefix}" aria-label="PaperHarbor home"><img src="${prefix}assets/mark.svg" width="39" height="36" alt="">PaperHarbor</a>`;
}

function header(prefix, isArticle) {
  const home = isArticle ? '../' : '';
  const article = isArticle ? './' : `./${articlePath}`;
  const navigation = `
        <a href="${home}#approach">Hosting</a>
        <a href="${home}#compare">Compare</a>
        <a href="${home}#pricing" data-pricing-nav="header">Pricing</a>
        <a href="${article}"${isArticle ? ' aria-current="page"' : ''}>LaTeX guide</a>
        <a href="${home}#faq">FAQ</a>
        <a href="/write/?login=1" class="git-link" data-write>Log in</a>`;
  return `<header class="site-header">
    <div class="wrap header-inner">
      ${brand(prefix)}
      <nav class="site-nav" aria-label="Main">${navigation}</nav>
      <a data-write class="button header-cta" href="/write/">Start Writing</a>
      <details class="mobile-menu">
        <summary class="menu-toggle" aria-label="Toggle navigation"><span></span><span></span></summary>
        <nav class="site-nav" aria-label="Main">${navigation}</nav>
      </details>
    </div>
  </header>`;
}

function footer(prefix) {
  return `<footer class="site-footer">
    <div class="wrap">
      <div class="footer-main">
        <div class="footer-brand">${brand(prefix || './')}<p>LaTeX writing, powered by the open-source community.</p>
          <p><strong>Customer support</strong><br><!--email_off--><a href="mailto:hello@paperharbor.org">hello@paperharbor.org</a><!--/email_off--></p>
        </div>
        <nav aria-label="PaperHarbor">
          <strong>PaperHarbor</strong>
          <a href="/write/" data-write>Start Writing</a>
          <a href="${prefix}#approach">Hosting options</a>
          <a href="${prefix}#pricing" data-pricing-nav="footer">Pricing</a>
          ${form ? `<a href="${prefix}#waitlist">Plan updates</a>` : ''}
        </nav>
        <nav aria-label="Resources">
          <strong>Resources</strong>
          <a href="${prefix}#compare">Compare plans</a>
          <a href="${prefix || './'}${articlePath}">LaTeX guide</a>
          <a href="${prefix}#faq">Common questions</a>
          <a href="/terms/">Terms of service</a>
          <a href="/privacy/">Privacy policy</a>
          <a href="/refunds/">Cancellations and refunds</a>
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

// The home gallery uses an image of each actual downloadable PDF.
async function demoMarkup() {
  const examples = ['waves','tides','depth'];
  const pages = await Promise.all(examples.map(async (file, i) => {
    const [source, png, initialPreview] = await Promise.all([
      readFile(new URL('assets/' + file + '.tex', src), 'utf8'),
      readFile(new URL('assets/' + file + '-page.png', src)),
      i ? null : readFile(new URL('assets/' + file + '-page.webp', src)),
    ]);
    // The WebP files are lossless encodings of the PDF's full-resolution PNG previews.
    const size = `width="${png.readUInt32BE(16)}" height="${png.readUInt32BE(20)}"`;
    const loading = i ? 'loading="lazy" decoding="async"' : 'loading="eager"';
    const image = i ? `./assets/${file}-page.webp` : 'data:image/webp;base64,' + initialPreview.toString('base64');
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
        <div class="pane-label">PDF preview <span>1 / 1</span></div>
        <div class="sheet" tabindex="0"><img ${loading} ${size} src="${image}" alt="First page of the sample PDF"></div>
      </div>
    </div>`;
  }));
  return `<figure class="demo" aria-label="Interactive LaTeX examples" data-view="preview">
    <div class="demo-head">
      <img src="./assets/mark.svg" width="24" height="22" alt="">
      <strong>Template preview</strong><span class="sample-note">Read only</span>
      <a data-write href="/write/?template=waves" class="use-template">Use template <span aria-hidden="true">→</span></a>
      <a href="./assets/waves.tex" class="download-source" download aria-label="Download .tex source for the current sample">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3V15M7 10L12 15 17 10M4 15V20H20V15"/></svg><span><span class="download-word">Download </span>.tex</span></a>
      <a href="./assets/waves.pdf" class="download-source download-pdf" download aria-label="Download the compiled PDF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3V15M7 10L12 15 17 10M4 15V20H20V15"/></svg><span>PDF</span></a>
      <button class="expand" type="button" aria-label="Expand sample" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15"/></svg></button>
    </div>
    <div class="demo-body">
      <div class="file-list" role="group" aria-label="Choose a LaTeX sample">
        <span>Examples</span>
        ${examples.map((file, i) => `<button type="button" data-sample="${file}" aria-pressed="${!i}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3H14L19 8V21H5ZM14 3V8H19M9 12H15M9 16H14"/></svg>${file}.tex</button>`).join('')}
      </div>
      <div class="pane-switch" role="group" aria-label="Viewing mode"><button type="button" data-mode="source" aria-pressed="false">Source</button><button type="button" data-mode="preview" aria-pressed="true">Preview</button></div>
      ${pages.join('')}
    </div>
    <figcaption>Choose a sample, then select “Use template” to open your own copy.</figcaption>
  </figure>`;
}

function planCta(key, label) {
  const featured = key === 'solo';
  const classes = featured ? 'button plan-button' : 'button button-outline plan-button';
  const link = key === 'team' && links.team;
  if (link) {
    const button = 'Early-bird offer';
    const test = process.env.CHECKOUT_MODE === 'test' ? 'Test · ' : '';
    return `<a class="${classes}" href="${escapeHtml(link.href)}" data-price="${key}" data-payment="${key}" target="_blank" rel="noopener noreferrer">${test}${button} <span aria-hidden="true">↗</span></a>`;
  }
  if (!form) return '<span class="plan-button">Coming soon</span>';
  const href = featured && selling ? '/write/?solo=start' : '#waitlist';
  const arrow = featured ? ' <span aria-hidden="true">→</span>' : '';
  return `<a class="${classes}" href="${href}" data-price="${key}">${label}${arrow}</a>`;
}

async function page(filename, prefix, pageUrl, values = {}) {
  const template = await readFile(new URL(filename, src), 'utf8');
  const url = escapeHtml(pageUrl ?? '');
  const tokens = {
    SITE_STYLE: '<style>' + styles.replaceAll('url("./', 'url("' + prefix + 'assets/') + motion + '</style>',
    HEADER: header(prefix, filename === 'article.html'),
    FOOTER: footer(filename === 'index.html' ? '' : prefix),
    PAGE_URL: url ? `<link rel="canonical" href="${url}">\n  <meta property="og:url" content="${url}">` : '',
    UMAMI_SCRIPT: [verification, metrics, analytics].filter(Boolean).join('\n  '),
    WRITER_CTA: '<a data-write class="button" href="/write/">Start Writing <span aria-hidden="true">→</span></a>',
    ARTICLE_INVITE: 'Try a template or bring your own .tex file. Compile and save in your browser for free.',
    ...values,
  };
  return template.replace(/{{([A-Z_]+)}}/g, (placeholder, name) => {
    if (!Object.hasOwn(tokens, name)) throw new Error(`Unrecognized template token ${placeholder}`);
    return tokens[name];
  });
}

const formspree = formspreeEndpoint();
const nativeList = !formspree && process.env.CF_WAITLIST === '1';
const vaultMode = process.env.VAULT_MODE || 'off';
const vault = vaultMode !== 'off';
const bucket = process.env.VAULT_BUCKET || '';
if (vault && (!nativeList || !siteOrigin || !['invite','test'].includes(vaultMode) ||
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
    (vaultMode === 'test') !== ['localhost','127.0.0.1'].includes(new URL(siteOrigin).hostname))) {
  throw new Error('Solo backup requires LIST, a private VAULT_BUCKET and its HTTPS origin. Use test on loopback or invite on the canonical site.');
}
const form = formspree || (nativeList ? '/api/waitlist' : '');
const analytics = analyticsTag();
const google = (process.env.GOOGLE_SITE_VERIFICATION || '').split(',').map(s => s.trim()).filter(Boolean);
if (google.some(s => !/^[a-zA-Z0-9_-]{20,100}$/.test(s))) throw new Error('Invalid Google verification tag.');
const verification = google.map(s => `<meta name="google-site-verification" content="${s}">`).join('\n  ');
const metrics = process.env.CF_EVENTS === '1' ? '<meta name="event-endpoint" content="/api/event">' : '';
const links = checkoutLinks(process.env);
const checkouts = links.team ? ['team'] : [];
if (solo?.mode === 'prod') checkouts.push('solo');
const pvuv = usePVUV ? {site:pvuvSite,origin:siteOrigin,checkout:checkouts} : null;
const terms = httpsUrl('EARLY_ACCESS_TERMS');
if (links.team && !terms) throw new Error('Provide EARLY_ACCESS_TERMS for the one-time offer, delivery, contact and refunds.');
const offer = terms && links.team
  ? `Early-bird payments are one-time purchases. <a href="${escapeHtml(terms.href)}">Read the offer, delivery date and refund terms</a> before paying.`
  : '';

const homeUrl = siteOrigin ? `${siteOrigin}/` : undefined;
const articleUrl = homeUrl ? `${homeUrl}${articlePath}` : undefined;
const shareImage = escapeHtml((siteOrigin || '') + '/assets/paperharbor-preview.png');
const shareAlt = 'PaperHarbor previews a LaTeX paper without uploading it. The source and its PDF appear side by side.';
const home = await page('index.html', './', homeUrl, {
  SHARE_CARD: `<meta property="og:site_name" content="PaperHarbor">
  <meta property="og:image" content="${shareImage}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${shareAlt}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Preview LaTeX without uploading your paper | PaperHarbor">
  <meta name="twitter:description" content="Open a .tex file or project ZIP and see the PDF before you sign up. Edit and export for free in your browser.">
  <meta name="twitter:image" content="${shareImage}">
  <meta name="twitter:image:alt" content="${shareAlt}">`,
  DEMO: await demoMarkup(),
  FAQ_LIST: faqMarkup(),
  FAQ_SCHEMA: faqSchema(),
  SOLO_CTA: planCta('solo', selling ? 'Get Solo' : 'Notify me'),
  TEAM_CTA: planCta('team', 'Join Team waitlist'),
  PRIVATE_CTA: planCta('private', 'Contact our team'),
  PAYMENT_STATUS: offer ? `<p class="payment-status">${offer}</p>` : '',
  WAITLIST_INTRO: form
    ? 'Get an email when your plan opens or ask about a private deployment. No payment required.'
    : 'Sign-ups are closed. You can compare the proposed plans above.',
  WAITLIST_ACTION: form ? `action="${escapeHtml(form)}"` : '',
  WAITLIST_DISABLED: form ? '' : 'disabled',
  WAITLIST_MESSAGE: form ? '' : 'Waitlist sign-ups will open once the form is connected.',
  WAITLIST_PRIVACY: nativeList
    ? '<p class="privacy">We keep your email, plan, source and optional answers on Cloudflare to send beta updates or reply to your inquiry. <!--email_off--><a href="mailto:hello@paperharbor.org">Contact us</a><!--/email_off--> to opt out or remove your request.</p>'
    : form
    ? '<p class="privacy">By submitting, you agree to receive project updates or a reply to your inquiry. Formspree processes your email, plan and sign-up source. Reply to any update to opt out. <a href="https://formspree.io/legal/privacy-policy/">Formspree privacy policy</a></p>'
    : '',
});
const guideSections = [
  ['shortlist', 'Shortlist'],
  ['ayakaleaf', 'Ayakaleaf Pro'],
  ['overleaf-ce', 'Overleaf Community Edition'],
  ['aldine', 'Aldine'],
  ['git-bridges', 'Three Git bridges'],
  ['hosted', 'Hosted options'],
  ['evaluation', 'Migration checklist'],
];
const article = await page('article.html', '../', articleUrl, {
  ARTICLE_SECTIONS: guideSections.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('\n          '),
});
// Pages uses a root 404.html to serve missing paths without falling back to the homepage.
const notFound = await page('404.html', '/', undefined, { BRAND: brand('/') });

// Discard generated routes and hashed bundles that belong to an earlier build.
await Promise.all([
  rm(new URL('_redirects', dist), { force: true }),
  rm(new URL('write/chunks/', dist), { recursive: true, force: true }),
]);
await mkdir(new URL(articlePath, dist), { recursive: true });
await Promise.all([
  buildPolicies(dist, siteOrigin, motion),
  writeFile(new URL('_routes.json', dist), JSON.stringify({ version: 1, include: ['/api/account', vault && '/api/vault', solo && '/api/subscription', solo && '/api/waffo', metrics && '/api/event', metrics && '/api/journey', nativeList && '/api/waitlist'].filter(Boolean), exclude: [] })),
  cp(new URL('assets/', src), new URL('assets/', dist), { recursive: true }),
  cp(new URL('auth/', src), new URL('auth/', dist), { recursive: true }),
  writeFile(new URL('index.html', dist), home),
  writeFile(new URL('404.html', dist), notFound),
  writeFile(new URL(`${articlePath}index.html`, dist), article),
  writeFile(new URL('robots.txt', dist), `User-agent: *\nAllow: /\n${homeUrl ? `Sitemap: ${homeUrl}sitemap.xml\n` : ''}`),
  homeUrl
    ? writeFile(new URL('sitemap.xml', dist), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${escapeHtml(homeUrl)}</loc></url><url><loc>${escapeHtml(articleUrl)}</loc></url></urlset>\n`)
    : rm(new URL('sitemap.xml', dist), { force: true }),
]);
await build({entryPoints:[new URL('assets/site.js',src).pathname],bundle:true,format:'iife',minify:true,
  define:{__PH_PVUV__:JSON.stringify(pvuv),__PH_SELLING__:JSON.stringify(selling)},
  target:['chrome110','safari16','firefox115'],outfile:new URL('assets/site.js',dist).pathname});
const pvWorker = new URL('assets/pvuv-worker.js',dist).pathname;
if (pvuv) {
  await build({entryPoints:['pvuv-worker.js'],absWorkingDir:new URL('.',import.meta.url).pathname,
    bundle:true,format:'iife',minify:true,define:{__PH_PVUV__:JSON.stringify(pvuv)},outfile:pvWorker});
} else await rm(pvWorker,{force:true});
await writeFile(new URL('assets/site.css', dist), siteStyles + motion);
await buildWriter(pvuv, vault ? {mode:vaultMode, origin:siteOrigin} : null, solo, motion);
// Reuse the exact writer login markup and icons, without loading the editor.
const authPath = new URL('auth/solo/', dist);
if (selling) {
  const writer = await readFile(new URL('write/index.html',dist),'utf8');
  const dialog = writer.match(/<dialog id="auth"[^>]*>[\s\S]*?<\/dialog>/)?.[0];
  if (!dialog) throw Error('Missing checkout sign-in dialog');
  await mkdir(authPath,{recursive:true});
  await build({entryPoints:['writer/checkout-auth.js'],bundle:true,format:'iife',minify:true,
    target:['chrome120','safari17.4','firefox128'],outfile:new URL('login.js',authPath).pathname});
  await cp(new URL('writer/checkout-auth.css',import.meta.url),new URL('login.css',authPath));
  await writeFile(new URL('index.html',authPath), `<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Sign in for Solo · PaperHarbor</title>
    <link rel="stylesheet" href="/write/writer.css"><link rel="stylesheet" href="/auth/solo/login.css">
    <script defer src="/auth/solo/login.js"></script></head><body>${dialog}</body></html>`);
} else await rm(authPath,{force:true,recursive:true});
// Pages may cache entry scripts for four hours after the HTML has changed.
// Keep the stable paths, but give browsers a new URL when the bytes change.
async function versionAssets(htmlPath, names) {
  const file = new URL(htmlPath, dist);
  let html = await readFile(file, 'utf8');
  for (const name of names) {
    const bytes = await readFile(new URL(name, dist));
    const version = createHash('sha256').update(bytes).digest('hex').slice(0,12);
    html = html.replace('/'+name+'"', '/'+name+'?v='+version+'"');
  }
  await writeFile(file, html);
}
await Promise.all([
  versionAssets('index.html', ['assets/site.js']),
  versionAssets(articlePath+'index.html', ['assets/site.js']),
  versionAssets('write/index.html', ['write/app.js','write/writer.css']),
  selling && versionAssets('auth/solo/index.html',['auth/solo/login.js','auth/solo/login.css','write/writer.css']),
]);
if (siteOrigin === 'https://paperharbor.org') {
  // Never move old /write/ sessions automatically. IndexedDB is origin-scoped.
  await writeFile(new URL('_redirects', dist), [
    'https://www.paperharbor.org/* https://paperharbor.org/:splat 301',
    'https://latex-writing-early-access.pages.dev/ https://paperharbor.org/ 302',
    'https://latex-writing-early-access.pages.dev/overleaf-alternatives/* https://paperharbor.org/overleaf-alternatives/:splat 302',
    ''
  ].join('\n'));
}
console.log('Built PaperHarbor home, guide and browser editor.');
console.log(`Waitlist: ${form ? 'configured' : 'disabled'}. Cloudflare events: ${!!metrics}. Umami: ${!!analytics}. Checkout links: ${checkouts.length}.`);
if (process.argv.includes('--pages')) {
  const db = process.env.METRICS_DB_ID;
  if (!siteOrigin || !metrics || !/^[a-f0-9-]{36}$/.test(db || '')) throw new Error('Configure SITE_URL, CF_EVENTS and METRICS_DB_ID.');
  const config = {
    name: 'latex-writing-early-access',
    pages_build_output_dir: './dist',
    compatibility_date: '2026-06-01',
    compatibility_flags: ['nodejs_compat'],
    d1_databases: [{ binding: 'METRICS', database_name: 'paperharbor-events', database_id: db }],
    vars: { SITE_ORIGIN: siteOrigin, SIGNUPS: form ? 'open' : 'closed', CHECKOUT_PLANS: checkouts.join(',') }
  };
  if (nativeList) {
    const list = process.env.WAITLIST_DB_ID;
    if (!/^[a-f0-9-]{36}$/.test(list || '') || list === db) throw new Error('Configure a separate WAITLIST_DB_ID.');
    config.d1_databases.push({ binding: 'LIST', database_name: 'paperharbor-waitlist', database_id: list });
  }
  if (vault) {
    config.r2_buckets = [{ binding: 'VAULT', bucket_name: bucket }];
    Object.assign(config.vars, { VAULT_ENABLED: '1', VAULT_MODE: vaultMode });
  }
  if (process.env.GOOGLE_ROLLOUT === 'preview') config.vars.GOOGLE_ROLLOUT = 'preview';
  if (pvuv && selling) config.vars.PVUV_SITE_ID = pvuv.site;
  if (solo) Object.assign(config.vars, {
    WAFFO_MODE: solo.mode, WAFFO_STORE_ID: process.env.WAFFO_STORE_ID, WAFFO_PRODUCT_ID: process.env.WAFFO_PRODUCT_ID
  });
  await writeFile(new URL('./wrangler.json', import.meta.url), JSON.stringify(config, null, 2));
}
