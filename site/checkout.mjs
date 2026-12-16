// Public product links only. Never put API keys or expiring checkout sessions in the page.
const pancake = /^https:\/\/pancake\.waffo\.ai\/store\/([a-zA-Z0-9][a-zA-Z0-9_-]*)\/product\/[a-zA-Z0-9][a-zA-Z0-9_-]*(\?test=true)?$/;
const stripe = /^https:\/\/buy\.stripe\.com\/(test_)?[a-zA-Z0-9]+$/;

// Only the mode and public policy paths are made available to the browser.
// Cloudflare provides the merchant credentials and the single sandbox user at runtime.
export function soloConfig(env, origin) {
  const mode = env.WAFFO_MODE || 'off';
  if (env.PAYMENT_LINK_SOLO) throw new Error('Solo requires authenticated checkout. Remove PAYMENT_LINK_SOLO.');
  if (mode === 'off') return null;
  if (!['test','prod'].includes(mode) || origin !== 'https://paperharbor.org' ||
      env.VAULT_MODE !== 'invite' || env.CF_WAITLIST !== '1' || env.CF_EVENTS !== '1' ||
      (env.CHECKOUT_MODE || 'off') !== 'off' ||
      !/^STO_[a-zA-Z0-9]{22}$/.test(env.WAFFO_STORE_ID || '') ||
      !/^PROD_[a-zA-Z0-9]{22}$/.test(env.WAFFO_PRODUCT_ID || '')) {
    throw new Error('Check Waffo mode, PaperHarbor store, product, canonical site, LIST, events and Solo backup settings.');
  }
  return {mode,origin,terms:'/terms/',privacy:'/privacy/',refunds:'/refunds/'};
}

export function checkoutLinks(env) {
  const links = {};
  let store;
  let provider;
  for (const [plan, suffix] of [['hosted-free', 'FREE'], ['solo', 'SOLO'], ['team', 'TEAM']]) {
    const key = 'PAYMENT_LINK_' + suffix;
    const raw = env[key];
    if (!raw) continue;
    const product = pancake.exec(raw);
    const legacy = stripe.exec(raw);
    if ((!product && !legacy) || /\s/.test(raw)) {
      throw new Error(key + ' requires a direct Waffo Pancake product link or Stripe Payment Link.');
    }
    const current = product ? 'pancake' : 'stripe';
    if (provider && provider !== current) throw new Error('Do not mix payment providers in one build.');
    provider = current;
    if (product) {
      if (plan === 'hosted-free') throw new Error('Leave PAYMENT_LINK_FREE empty for Waffo Pancake.');
      if (store && store !== product[1]) throw new Error('Use one PaperHarbor store for both plans.');
      store = product[1];
    }
    const mode = (product ? product[2] : legacy[1]) ? 'test' : 'live';
    if (env.CHECKOUT_MODE !== mode) throw new Error(key + ' requires CHECKOUT_MODE=' + mode);
    links[plan] = new URL(raw);
  }
  if (links.solo && links.solo.href === links.team?.href) {
    throw new Error('Solo and Team must use different products.');
  }
  return links;
}
