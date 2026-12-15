import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const src = new URL('./src/', import.meta.url);
const dist = new URL('./dist/', import.meta.url);
const articlePath = 'overleaf-alternatives/';

const faqs = [
  {
    question: 'Can I use PaperHarbor today?',
    answer: 'PaperHarbor is a prelaunch proposal. The self-hosted, managed, and private editions are in planning, with feature and deployment validation still pending.',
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
    answer: 'PaperHarbor is an independent proposal. Overleaf Server Pro is Overleaf’s commercial on-premises product and is offered through its sales team.',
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
  return `<script async id="umami-tracker" src="${escapeHtml(script.href)}" data-website-id="${escapeHtml(id)}"${override}></script>`;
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

function header(prefix, isArticle) {
  const home = isArticle ? '../' : './';
  const article = isArticle ? './' : `./${articlePath}`;
  return `<header class="site-header">
    <div class="wrap header-inner">
      <a class="brand" href="${home}" aria-label="PaperHarbor home"><img src="${prefix}assets/mark.svg" width="32" height="32" alt="">PaperHarbor</a>
      <nav class="site-nav" aria-label="Main">
        <a href="${home}#approach">Approach</a>
        <a href="${home}#pricing" data-pricing-nav="header">Pricing</a>
        <a href="${article}"${isArticle ? ' aria-current="page"' : ''}>Alternatives</a>
        <a class="button header-cta" href="${home}#waitlist">Join the waitlist <span aria-hidden="true">↗</span></a>
      </nav>
    </div>
  </header>`;
}

function footer(prefix) {
  return `<footer class="site-footer">
    <div class="wrap footer-inner">
      <div class="footer-status">
        <p>PaperHarbor is a working name for an independent project planned around open-source community development.</p>
        <p>The proposed upstream, Ayakaleaf Pro, is released under <a href="https://spdx.org/licenses/AGPL-3.0-only.html">AGPL-3.0</a>.</p>
      </div>
      <nav class="footer-links" aria-label="Footer">
        <a href="https://github.com/lujez587-spec/latex-writing-early-access">Source code</a>
        <a href="${prefix}#pricing" data-pricing-nav="footer">Pricing</a>
        <a href="${prefix}#faq">FAQ</a>
        <a href="${prefix}#waitlist">Waitlist</a>
      </nav>
    </div>
  </footer>`;
}

function planCta(plan, link) {
  const key = plan.toLowerCase();
  const classes = plan === 'Solo' ? 'button plan-button' : 'button button-outline plan-button';
  if (link) {
    return `<a class="${classes}" href="${escapeHtml(link.href)}" data-price="${key}" data-payment="${key}" target="_blank" rel="noopener noreferrer" aria-label="Open ${plan} payment link in a new tab">${plan} payment link <span aria-hidden="true">↗</span></a>`;
  }
  return `<a class="${classes}" href="#waitlist" data-price="${key}">${plan} interest <span aria-hidden="true">↗</span></a>`;
}

async function page(filename, prefix, pageUrl, values = {}) {
  const template = await readFile(new URL(filename, src), 'utf8');
  const url = escapeHtml(pageUrl ?? '');
  const tokens = {
    HEADER: header(prefix, filename === 'article.html'),
    FOOTER: footer(prefix),
    PAGE_URL: url ? `<link rel="canonical" href="${url}">\n  <meta property="og:url" content="${url}">` : '',
    UMAMI_SCRIPT: analytics,
    ...values,
  };
  return template.replace(/{{([A-Z_]+)}}/g, (placeholder, name) => {
    if (!Object.hasOwn(tokens, name)) throw new Error(`Unrecognized template token ${placeholder}`);
    return tokens[name];
  });
}

const siteOrigin = originUrl('SITE_URL');
const form = formspreeEndpoint();
const analytics = analyticsTag();
const solo = httpsUrl('PAYMENT_LINK_SOLO');
const team = httpsUrl('PAYMENT_LINK_TEAM');

const homeUrl = siteOrigin ? `${siteOrigin}/` : undefined;
const articleUrl = homeUrl ? `${homeUrl}${articlePath}` : undefined;
const home = await page('index.html', './', homeUrl, {
  FAQ_LIST: faqMarkup(),
  FAQ_SCHEMA: faqSchema(),
  SOLO_CTA: planCta('Solo', solo),
  TEAM_CTA: planCta('Team', team),
  PAYMENT_STATUS: solo || team
    ? '<p class="payment-status">Payment links appear only for plans with a connected checkout. Check the terms on the payment page before paying.</p>'
    : form
      ? '<p class="payment-status">Checkout is not configured. You can share which edition interests you through the waitlist.</p>'
      : '<p class="payment-status">Checkout and sign-ups are closed. This page previews the planned editions.</p>',
  WAITLIST_INTRO: form
    ? 'Leave your email for PaperHarbor launch updates. Select Private for a dedicated deployment inquiry or tell us which other edition interests you.'
    : 'This preview shows the information we plan to collect when early-access sign-ups open.',
  WAITLIST_ACTION: form ? `action="${escapeHtml(form)}"` : '',
  WAITLIST_DISABLED: form ? '' : 'disabled',
  WAITLIST_MESSAGE: form ? '' : 'Waitlist sign-ups will open once the form is connected.',
  WAITLIST_PRIVACY: form
    ? '<p class="privacy">Email and plan interest are sent to Formspree for PaperHarbor launch updates. <a href="https://formspree.io/legal/privacy-policy/">Formspree privacy policy</a></p>'
    : '',
});
const article = await page('article.html', '../', articleUrl);

await mkdir(new URL(articlePath, dist), { recursive: true });
await Promise.all([
  cp(new URL('assets/', src), new URL('assets/', dist), { recursive: true }),
  writeFile(new URL('index.html', dist), home),
  writeFile(new URL(`${articlePath}index.html`, dist), article),
  writeFile(new URL('robots.txt', dist), `User-agent: *\nAllow: /\n${homeUrl ? `Sitemap: ${homeUrl}sitemap.xml\n` : ''}`),
  homeUrl
    ? writeFile(new URL('sitemap.xml', dist), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${escapeHtml(homeUrl)}</loc></url><url><loc>${escapeHtml(articleUrl)}</loc></url></urlset>\n`)
    : rm(new URL('sitemap.xml', dist), { force: true }),
]);
console.log('Built PaperHarbor home and guide in dist/.');
console.log(`Waitlist: ${form ? 'connected' : 'disabled'}. Umami: ${analytics ? 'configured' : 'disabled'}. Checkout links: ${[solo, team].filter(Boolean).length}.`);
