import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const src = new URL('./src/', import.meta.url);
const dist = new URL('./dist/', import.meta.url);
const articlePath = 'overleaf-alternatives/';
// Small enough to send in the document, avoiding a render-blocking round trip.
const styles = await readFile(new URL('assets/site.css', src), 'utf8');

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
    answer: 'We plan to evaluate Ayakaleaf Pro, an independent AGPL-3.0 project based on Overleaf Community Edition. Its Git, review, and compilation features must be verified against our proposed configuration.',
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
  return `<a class="button${nav ? ' header-cta' : ''}" href="${destination}"${attr}>${form ? 'Join the waitlist' : 'Explore plans'} <span aria-hidden="true">↓</span></a>`;
}

function header(prefix, isArticle) {
  const home = isArticle ? '../' : './';
  const article = isArticle ? './' : `./${articlePath}`;
  return `<header class="site-header">
    <div class="wrap header-inner">
      <a class="brand" href="${home}" aria-label="PaperHarbor home"><img src="${prefix}assets/mark.svg" width="32" height="32" alt="">PaperHarbor</a>
      <nav class="site-nav" aria-label="Main">
        <a href="${isArticle ? home : ''}#approach">Approach</a>
        <a href="${isArticle ? home : ''}#pricing" data-pricing-nav="header">Pricing</a>
        <a href="${article}"${isArticle ? ' aria-current="page"' : ''}>Alternatives</a>
        ${primaryCta(isArticle, true)}
      </nav>
    </div>
  </header>`;
}

function footer(prefix) {
  return `<footer class="site-footer">
    <div class="wrap footer-inner">
      <div class="footer-status">
        <p>Powered by the open-source community. PaperHarbor is independent of Overleaf and Ayakaleaf.</p>
        <p>Our code and Ayakaleaf Pro are licensed under <a href="https://github.com/lujez587-spec/latex-writing-early-access/blob/main/LICENSE">AGPL-3.0</a>.</p>
      </div>
      <nav class="footer-links" aria-label="Footer">
        <a href="https://github.com/lujez587-spec/latex-writing-early-access">Source code</a>
        <a href="${prefix}#pricing" data-pricing-nav="footer">Pricing</a>
        <a href="${prefix}#faq">FAQ</a>
        ${form ? `<a href="${prefix}#waitlist">Waitlist</a>` : ''}
      </nav>
    </div>
  </footer>`;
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
  return `<a class="${classes}" href="#waitlist" data-price="${key}">${label} <span aria-hidden="true">↓</span></a>`;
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
