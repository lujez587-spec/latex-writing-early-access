'use strict';

const tracker = document.getElementById('umami-tracker');
const pendingEvents = [];

function sendEvent(name, data) {
  const operation = window.umami?.track(name, data);
  operation?.catch?.(() => {});
}

function track(name, data) {
  if (!tracker) return;
  if (typeof window.umami?.track === 'function') {
    sendEvent(name, data);
  } else if (pendingEvents.length < 12) {
    pendingEvents.push([name, data]);
  }
}

tracker?.addEventListener('load', () => {
  for (const [name, data] of pendingEvents.splice(0)) sendEvent(name, data);
});
tracker?.addEventListener('error', () => {
  pendingEvents.length = 0;
});

const waitlist = document.querySelector('[data-waitlist]');
const planInterest = waitlist?.elements.namedItem('plan');

function handlePricingClick(event) {
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest('a[data-pricing-nav], a[data-price]');
  if (!link) return;

  const plan = link.dataset.price;
  if (plan) {
    track('pricing_click', { placement: 'plan', plan });
    if (link.dataset.payment) track('payment_link_click', { plan });
    if (event.type === 'click' && !link.dataset.payment && planInterest) planInterest.value = plan;
    return;
  }
  track('pricing_click', { placement: link.dataset.pricingNav });
}

document.addEventListener('click', handlePricingClick);
document.addEventListener('auxclick', (event) => {
  if (event.button === 1) handlePricingClick(event);
});

if (waitlist?.hasAttribute('action')) {
  const fieldset = waitlist.querySelector('fieldset');
  const status = document.getElementById('waitlist-status');

  function setStatus(state, message) {
    status.dataset.state = state;
    status.textContent = message;
  }

  waitlist.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (fieldset.disabled) return;

    const fields = new FormData(waitlist);
    fieldset.disabled = true;
    setStatus('pending', 'Submitting…');

    try {
      const response = await fetch(waitlist.action, {
        method: 'POST',
        body: fields,
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) {
        setStatus('error', response.status === 429
          ? 'Too many attempts. Please wait a moment and try again.'
          : 'The waitlist could not accept your email. Check it and try again.');
        return;
      }

      const receipt = await response.json();
      if (!receipt || receipt.ok === false || receipt.error || receipt.errors?.length) {
        setStatus('error', 'The waitlist could not confirm your signup. Please try again.');
        return;
      }

      waitlist.reset();
      setStatus('success', 'You’re on the list. Thanks for your interest in PaperHarbor.');
      const plan = fields.get('plan');
      track('waitlist_submit', plan ? { plan } : {});
    } catch {
      setStatus('error', 'We couldn’t confirm your signup. Please check your connection and try again.');
    } finally {
      fieldset.disabled = false;
    }
  });
}

const article = document.querySelector('[data-article]');
if (article && tracker) {
  function captureRead() {
    const bounds = article.getBoundingClientRect();
    const midpoint = bounds.top + bounds.height / 2;
    if (document.visibilityState !== 'visible' || bounds.bottom <= 0 || midpoint > window.innerHeight) return;

    window.removeEventListener('scroll', captureRead);
    window.removeEventListener('resize', captureRead);
    document.removeEventListener('visibilitychange', captureRead);
    track('article_read', { slug: 'overleaf-alternatives' });
  }

  window.addEventListener('scroll', captureRead, { passive: true });
  window.addEventListener('resize', captureRead);
  document.addEventListener('visibilitychange', captureRead);
  captureRead();
}
