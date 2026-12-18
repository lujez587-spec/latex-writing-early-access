'use strict';
import {startJourney,allowsMetrics} from '../../journey.js';
import {offers} from '../../growth-config.js';
import {pricingCheckout} from '../../pricing-checkout.js';

// Some Pages edges still serve the former landing and guide as static 200s.
// The editor has its own entry point and must stay on the original origin.
if (location.hostname === 'latex-writing-early-access.pages.dev') {
  const target = document.querySelector('link[rel="canonical"]')?.href;
  if (target === 'https://paperharbor.org/' || target === 'https://paperharbor.org/overleaf-alternatives/') {
    location.replace(target + location.search + location.hash);
  }
}

const tracker = document.getElementById('umami-tracker');
const eventsUrl = document.querySelector('meta[name="event-endpoint"]')?.content;
const isGuide = Boolean(document.querySelector('[data-article]'));
const params = new URLSearchParams(location.search);
const source = isGuide || params.get('from') === 'guide' ? 'guide' : 'homepage';
const isTest = params.get('qa') === '1';
const journey = startJourney(isGuide?'guide':'homepage',!!eventsUrl &&
  location.hostname !== 'latex-writing-early-access.pages.dev',isTest);
const {record} = journey;
let signedInEmail='';

// Transitions belong to the interaction that changed the content. Initial paint is immediate.
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const entrances = new Map();
function reveal(element, { from = .68, offset = 0 } = {}) {
  if (!element || motion.matches || !element.animate) return;
  entrances.get(element)?.cancel();
  const tokens = getComputedStyle(element);
  const animation = element.animate([
    { opacity: from, transform: `translateY(${offset}px)` },
    { opacity: 1, transform: 'translateY(0)' }
  ], {
    duration: parseFloat(tokens.getPropertyValue('--ph-mid')) || 180,
    easing: tokens.getPropertyValue('--ph-ease').trim() || 'ease-out'
  });
  entrances.set(element, animation);
  const clear = () => {
    if (entrances.get(element) === animation) entrances.delete(element);
  };
  animation.onfinish = animation.oncancel = clear;
}
function reduceMotion(event) {
  if (event.matches) for (const animation of entrances.values()) animation.cancel();
}
if (motion.addEventListener) motion.addEventListener('change', reduceMotion);
else motion.addListener(reduceMotion);

function writerUrl(path) {
  const target = new URL(path,location.href);
  if(isTest) target.searchParams.set('qa','1');
  return target.href;
}
document.querySelectorAll('[data-write]').forEach(a=>a.href=writerUrl(a.href));
// Refresh the navigation after a session change, including a back/forward restoration.
const writerLogins = document.querySelectorAll('.git-link[data-write]');
function showAccount(user) {
  signedInEmail=user?.email||'';
  writerLogins.forEach(link => { link.textContent = user ? 'My papers' : 'Log in'; });
}
window.addEventListener('pageshow', () => {
  fetch(writerUrl('/api/account'), { cache:'no-store' })
    .then(response => response.json())
    .then(({ user }) => showAccount(user))
    .catch(() => {});
});

// Keep both automatic pageviews and optional custom events free of query strings.
window.cleanAnalytics = (_type, payload) => {
  const safe = { ...payload, url: isGuide ? '/overleaf-alternatives/' : '/' };
  try { safe.referrer = new URL(payload.referrer).origin; } catch { safe.referrer = ''; }
  return safe;
};

function track(event, data = {}) {
  if (!allowsMetrics()) return;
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

if (isTest) document.querySelectorAll('a[href]').forEach(a=>{
  if(a.origin===location.origin && ['/', '/write/', '/overleaf-alternatives/'].includes(a.pathname)
    && !a.getAttribute('href').startsWith('#')) a.href=writerUrl(a.href);
});
const form = document.querySelector('form[data-waitlist][action]');
const planField = form?.elements.namedItem('plan');
const label = form?.querySelector('[data-submit-label]');
const intent = form?.elements.namedItem('intent');
const prices = {solo:'$7/month for Solo', team:'$12 per person each month for Team'};
const isPrivate = () => planField?.value === 'private';
// The Solo button always opens the subscription flow on the live site.
// Availability only affects the separate email signup form.
const soloLink = document.querySelector('a[data-price="solo"]');
if (soloLink && form && soloLink.pathname === '/write/' && isTest) soloLink.href='#waitlist';
if (soloLink && form && soloLink.pathname === '/write/' && !isTest) {
  if (__PH_SELLING__ && location.origin==='https://paperharbor.org') pricingCheckout(soloLink,record,showAccount,journey.solo);
  const soloOption = planField.querySelector('option[value="solo"]');
  window.addEventListener('pageshow', async () => {
    try {
      const response = await fetch('/api/subscription?availability=1', {
        credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(5000)
      });
      if (!response.ok) return;
      const state = await response.json();
      if (!state.ok) return;
      // Don't discard a visitor’s in-progress request on back navigation.
      soloOption.hidden = state.checkout === true && planField.value !== 'solo';
    } catch { /* A failed readiness check leaves the plain signup link intact. */ }
  });
}
const waitlistTitle = document.querySelector('#waitlist-title');
const waitlistIntro = document.querySelector('#waitlist-intro');
const defaultTitle = waitlistTitle?.textContent;
const defaultIntro = waitlistIntro?.textContent;
function submitText(){
  label.textContent = isPrivate() ? 'Request a conversation' :
    intent.checked ? 'Confirm interest & join' :
    planField.value==='solo' ? 'Notify me' : 'Join the waitlist';
}
function reflectPlan() {
  if (!form) return;
  const plan=planField.value;
  waitlistTitle.textContent = isPrivate() ? 'Talk to our team' :
    plan==='solo' ? 'Get notified about Solo' : plan==='team' ? 'Join the Team waitlist' : defaultTitle;
  waitlistIntro.textContent = isPrivate() ? 'Tell us where to reach you about a dedicated deployment.' :
    plan==='solo' ? 'We’ll email you when you can subscribe. No account or payment required.' :
    plan==='team' ? 'We’ll email you when shared editing is ready to try.' : defaultIntro;
  const choice=Object.hasOwn(offers,plan);
  const offer=choice?offers[plan]:'';
  if(intent.value!==offer)intent.checked=false;
  intent.closest('label').hidden=intent.hidden=intent.disabled=!choice;
  intent.value=offer;
  form.querySelector('[data-offer]').textContent=choice?'I’d pay '+prices[plan]+'.':'';
  submitText();
  document.getElementById('private-note').hidden = !isPrivate();
}
const plansSection = document.querySelector('.plans');
if (plansSection && journey.enabled && 'IntersectionObserver' in window) {
  const observePrice = () => {
    const rect=plansSection.getBoundingClientRect();
    if(document.visibilityState==='visible'&&rect.top<innerHeight-40&&rect.bottom>40) {
      record('pricing_view');
      observer.disconnect();
      document.removeEventListener('visibilitychange',observePrice);
    }
  };
  const observer=new IntersectionObserver(observePrice,{rootMargin:'-41px 0px'});
  observer.observe(plansSection);
  document.addEventListener('visibilitychange',observePrice);
}
function handlePricingClick(event) {
  if (!(event.target instanceof Element)) return;
  if (event.target.closest('a[data-write]:not(.git-link)')) record('start_writing');
  const link = event.target.closest('a[data-pricing-nav], a[data-price]');
  if (!link) return;
  const plan = link.dataset.price;
  if (!plan) return track('pricing_click', { placement: link.dataset.pricingNav });
  record('pricing_view');
  record('plan_click',{plan});
  track('pricing_click', { placement: 'plan', plan });
  if (link.dataset.payment) {
    record('payment_link_click',{plan});
    return track('payment_link_click', { plan });
  }
  if (link.hash==='#waitlist' && event.type === 'click' && planField && !form.querySelector('fieldset').disabled) {
    if (form.action===location.origin+'/api/waitlist' && signedInEmail && !form.elements.email.value)
      form.elements.email.value=signedInEmail;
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
    if (message) reveal(status);
  }
  function invalid(message = '') {
    error.textContent = message;
    email.setAttribute('aria-invalid', String(!!message));
    if (message) { email.focus(); reveal(error); }
  }
  email.addEventListener('input', () => { invalid(); say(); });
  intent.addEventListener('change',()=>{submitText();say();});
  form.elements.heard_from.addEventListener('change',()=>say());
  planField.addEventListener('change', () => { reflectPlan(); say(); });
  if (params.get('plan') === 'solo' && location.hash === '#waitlist' && !planField.value) {
    planField.value = 'solo';
  }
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
    const paid = intent.checked && !!offers[plan] && fields.get('intent')===offers[plan];
    for(const [key,value] of Object.entries(journey.fields()))fields.set(key,value);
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
        paid ? 'Interest confirmed. We’ll email you when the plan opens. You haven’t been charged.' :
        'You’re on the waitlist. We’ll email you when early access opens.');
      track('waitlist_submit', plan ? { plan } : {});
      record(inquiry?'private_inquiry':'waitlist_submit',{plan});
      if(paid)record('paid_intent',{plan});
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
    journey.readGuide?.();
  }
  window.addEventListener('scroll', captureRead, { passive: true });
  window.addEventListener('resize', captureRead);
  document.addEventListener('visibilitychange', captureRead);
  captureRead();
}

document.documentElement.classList.add('js');
function showMeasurement() {
  const details = document.getElementById('measurement');
  if (details && location.hash === '#measurement') details.open = true;
}
showMeasurement();
window.addEventListener('hashchange', showMeasurement);
const menu = document.querySelector('.mobile-menu');
const toggle = (control, state = control.getAttribute('aria-expanded') !== 'true') => {
  control.setAttribute('aria-expanded', String(state));
};
document.addEventListener('click', event => {
  if (menu?.open && (!menu.contains(event.target) || event.target.closest('nav a'))) menu.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu?.open) {
    menu.open = false;
    menu.querySelector('summary').focus();
  }
});
menu?.addEventListener('focusout', event => {
  if (!menu.contains(event.relatedTarget)) menu.open = false;
});

const demo = document.querySelector('.demo');
if (demo) {
  const files = demo.querySelectorAll('[data-sample]');
  const modes = demo.querySelectorAll('[data-mode]');
  const select = (buttons, current) => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(current === button));
  };
  for (const file of files) file.addEventListener('click', () => {
    if (file.getAttribute('aria-pressed') === 'true') return;
    select(files, file);
    for (const view of demo.querySelectorAll('[data-file]')) view.hidden = view.dataset.file !== file.dataset.sample;
    reveal(demo.querySelector('[data-file]:not([hidden])'));
    demo.querySelector('.download-source').href = './assets/' + file.dataset.sample + '.tex';
    demo.querySelector('.use-template').href = writerUrl('/write/?template='+file.dataset.sample);
    demo.querySelector('.download-pdf').href = './assets/' + file.dataset.sample + '.pdf';
  });
  for (const mode of modes) mode.addEventListener('click', () => {
    if (mode.getAttribute('aria-pressed') === 'true') return;
    select(modes, mode);
    demo.dataset.view = mode.dataset.mode;
    const visible = demo.querySelector('[data-file]:not([hidden])');
    reveal(visible.querySelector(mode.dataset.mode === 'source' ? '.source-pane' : '.output-pane'));
  });

  // Copy the exact local file, preserving whitespace, escapes and blank lines.
  const copyTimers = new WeakMap();
  for (const copy of demo.querySelectorAll('.copy-source')) copy.addEventListener('click', async () => {
    const code = copy.closest('.source-pane').querySelector('.code');
    const text = Array.from(code.children, line => line.textContent).join('\n') + '\n';
    const message = copy.querySelector('span');
    try {
      await navigator.clipboard.writeText(text);
      message.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      message.textContent = 'Selected';
    }
    reveal(message);
    clearTimeout(copyTimers.get(copy));
    copyTimers.set(copy, setTimeout(() => { message.textContent = 'Copy'; }, 2400));
  });

  const expand = demo.querySelector('.expand');
  const modal = document.createElement('dialog');
  modal.setAttribute('aria-label', 'Expanded LaTeX sample');
  document.body.append(modal);
  const home = demo.parentElement;
  const originalIcon = expand.innerHTML;
  expand.addEventListener('click', () => {
    if (modal.open) return modal.close();
    home.style.minHeight = home.offsetHeight + 'px';
    modal.append(demo);
    toggle(expand, true);
    expand.setAttribute('aria-label', 'Close expanded sample');
    expand.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5L19 19M5 19L19 5"/></svg>';
    modal.showModal();
    reveal(demo, { from: .8, offset: 4 });
    expand.focus({ preventScroll: true });
  });
  modal.addEventListener('click', event => { if (event.target === modal) modal.close(); });
  modal.addEventListener('close', () => {
    home.append(demo);
    home.style.minHeight = '';
    reveal(demo, { from: .85 });
    toggle(expand, false);
    expand.setAttribute('aria-label', 'Expand sample');
    expand.innerHTML = originalIcon;
    expand.focus({ preventScroll: true });
  });

  const filter = document.querySelector('.feature-select');
  const chooseFeature = () => {
    const choice = filter.querySelector('select').value;
    document.querySelectorAll('.plan-comparison tbody tr').forEach(row => {
      row.classList.toggle('other-feature', choice !== 'All features' && row.querySelector('th').textContent !== choice);
    });
  };
  filter.hidden = false;
  filter.addEventListener('change', () => {
    chooseFeature();
    reveal(document.querySelector('.plan-comparison .comparison'));
  });
  chooseFeature();

  const options = document.querySelectorAll('.hosting-options details');
  const captions = ['Your lab’s server', 'Managed by PaperHarbor', 'Dedicated installation'];
  options.forEach((option, index) => option.addEventListener('toggle', () => {
    if (!option.open) return;
    document.querySelector('.drawing').dataset.host = index;
    document.getElementById('host-label').textContent = captions[index];
  }));
}

if (article) {
  const toc = document.querySelector('.contents-disclosure');
  const anchors = [...document.querySelectorAll('.contents a')];
  const sections = [...document.querySelectorAll('.contents-sidebar a')].map(link => document.querySelector(link.hash));
  toc.addEventListener('click', event => {
    if (event.target.closest('a')) toc.open = false;
  });
  let current = -1;
  function markSection() {
    let index = 0;
    sections.forEach((section, i) => {
      if (section.getBoundingClientRect().top < innerHeight * .3) index = i;
    });
    if (index === current) return;
    current = index;
    anchors.forEach(link => link.hash === '#' + sections[index].id
      ? link.setAttribute('aria-current', 'location') : link.removeAttribute('aria-current'));
  }
  window.addEventListener('scroll', markSection, { passive: true });
  window.addEventListener('resize', markSection);
  markSection();

  // A temporary reading aid. Checklist state stays on this page.
  const progress = document.querySelector('.check-progress');
  const items = [...article.querySelectorAll('.test-list li')].map((item, i) => {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.id = 'review-' + i;
    const text = document.createElement('label');
    text.htmlFor = checkbox.id;
    text.append(...item.childNodes);
    item.append(checkbox, text);
    return checkbox;
  });
  const reset = progress.querySelector('button');
  let previous = null;
  function report() {
    const done = items.filter(item => item.checked).length;
    reset.disabled = !done && !previous;
    reset.textContent = previous ? 'Undo reset' : 'Reset';
    progress.querySelector('progress').value = done;
    progress.querySelector('span').textContent = done + ' of ' + items.length + ' checked';
  }
  items.forEach(item => item.addEventListener('change', () => {
    previous = null;
    report();
  }));
  reset.addEventListener('click', () => {
    if (previous) {
      items.forEach((item, index) => { item.checked = previous[index]; });
      previous = null;
    } else {
      previous = items.map(item => item.checked);
      items.forEach(item => { item.checked = false; });
    }
    report();
    reveal(progress.querySelector('span'));
  });
  report();
  progress.hidden = false;
}
