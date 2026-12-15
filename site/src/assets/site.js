'use strict';

const tracker = document.getElementById('umami-tracker');
const eventsUrl = document.querySelector('meta[name="event-endpoint"]')?.content;
const isGuide = Boolean(document.querySelector('[data-article]'));
const params = new URLSearchParams(location.search);
const source = isGuide || params.get('from') === 'guide' ? 'guide' : 'homepage';
const isTest = params.get('qa') === '1';

// Keep both automatic pageviews and optional custom events free of query strings.
window.cleanAnalytics = (_type, payload) => {
  const safe = { ...payload, url: isGuide ? '/overleaf-alternatives/' : '/' };
  try { safe.referrer = new URL(payload.referrer).origin; } catch { safe.referrer = ''; }
  return safe;
};

function track(event, data = {}) {
  // Neither collector may change a signup result or block a normal link.
  if (eventsUrl) {
    try {
      fetch(eventsUrl, {
        method: 'POST', keepalive: true, credentials: 'omit', referrerPolicy: 'origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, ...data, source, test: isTest }),
      }).catch(() => {});
    } catch {}
  }
  if (tracker && !isTest) {
    try { window.umami?.track?.(event, { ...data, source })?.catch?.(() => {}); } catch {}
  }
}

if (isGuide) {
  document.querySelectorAll('a[href^="../#"]').forEach(a => {
    const target = new URL(a.href);
    target.searchParams.set('from', 'guide');
    if (isTest) target.searchParams.set('qa', '1');
    a.href = target.href;
  });
}

const form = document.querySelector('form[data-waitlist][action]');
const planField = form?.elements.namedItem('plan');
const label = form?.querySelector('[data-submit-label]');
const isPrivate = () => planField?.value === 'private';
function reflectPlan() {
  if (!form) return;
  label.textContent = isPrivate() ? 'Request a conversation' : 'Join the waitlist';
  document.getElementById('private-note').hidden = !isPrivate();
}
function handlePricingClick(event) {
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest('a[data-pricing-nav], a[data-price]');
  if (!link) return;
  const plan = link.dataset.price;
  if (!plan) return track('pricing_click', { placement: link.dataset.pricingNav });
  track('pricing_click', { placement: 'plan', plan });
  if (link.dataset.payment) return track('payment_link_click', { plan });
  if (event.type === 'click' && planField && !form.querySelector('fieldset').disabled) {
    planField.value = plan;
    planField.dispatchEvent(new Event('change'));
  }
}
document.addEventListener('click', handlePricingClick);
document.addEventListener('auxclick', event => {
  if (event.button === 1) handlePricingClick(event);
});

if (form) {
  const email = form.elements.namedItem('email');
  const fieldset = form.querySelector('fieldset');
  const status = document.getElementById('waitlist-status');
  const error = document.getElementById('email-error');
  form.elements.namedItem('source').value = source;
  form.noValidate = true;
  function say(state = '', message = '') {
    status.dataset.state = state;
    status.textContent = message;
  }
  function invalid(message = '') {
    error.textContent = message;
    email.setAttribute('aria-invalid', String(!!message));
    if (message) email.focus();
  }
  email.addEventListener('input', () => { invalid(); say(); });
  planField.addEventListener('change', () => { reflectPlan(); say(); });
  reflectPlan();

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (fieldset.disabled || form.elements.namedItem('_gotcha').value) return;
    email.value = email.value.trim();
    if (!email.validity.valid || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value)) {
      invalid('Enter your full email address, for example alex@university.edu.');
      return;
    }
    invalid();
    const fields = new FormData(form);
    const plan = planField.value;
    const inquiry = isPrivate();
    if (isTest) fields.set('source', 'internal-test');
    fields.set('request', inquiry ? 'private-inquiry' : 'waitlist');
    fieldset.disabled = true;
    form.setAttribute('aria-busy', 'true');
    label.textContent = 'Sending…';
    say('pending', 'Sending your request…');
    try {
      const response = await fetch(form.action, {
        method: 'POST', body: fields, headers: { Accept: 'application/json' },
        referrerPolicy: 'origin', signal: AbortSignal.timeout(18000),
      });
      if (!response.ok) {
        say('error', response.status === 429
          ? 'Too many attempts. Please wait a minute and try again.'
          : 'We couldn’t save your request. Check your details and try again.');
        return;
      }
      const receipt = await response.json();
      if (receipt?.ok !== true || receipt.error || receipt.errors?.length) {
        say('error', 'We couldn’t confirm receipt. Your email is still here so you can retry.');
        return;
      }
      form.reset();
      say('success', inquiry ? 'Inquiry received. We’ll follow up about your lab’s deployment.' :
        'You’re on the waitlist. We’ll email you when early access opens.');
      track('waitlist_submit', plan ? { plan } : {});
    } catch {
      say('error', 'We couldn’t confirm receipt. Check your connection and try again.');
    } finally {
      form.removeAttribute('aria-busy');
      fieldset.disabled = false;
      reflectPlan();
    }
  });
}

const article = document.querySelector('[data-article]');
if (article && (tracker || eventsUrl)) {
  function captureRead() {
    const bounds = article.getBoundingClientRect();
    if (document.visibilityState !== 'visible' || bounds.bottom <= 0 ||
        bounds.top + bounds.height / 2 > window.innerHeight) return;
    window.removeEventListener('scroll', captureRead);
    window.removeEventListener('resize', captureRead);
    document.removeEventListener('visibilitychange', captureRead);
    track('article_read');
  }
  window.addEventListener('scroll', captureRead, { passive: true });
  window.addEventListener('resize', captureRead);
  document.addEventListener('visibilitychange', captureRead);
  captureRead();
}
