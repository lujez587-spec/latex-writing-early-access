import test from 'node:test';
import assert from 'node:assert/strict';
import { checkoutLinks } from './checkout.mjs';

const item = 'https://pancake.waffo.ai/store/example-lab/product/PROD_example';
const sample = item + '?test=true';
const solo = (link, mode = 'test') => checkoutLinks({ CHECKOUT_MODE: mode, PAYMENT_LINK_SOLO: link });

test('An unconfigured site keeps all waitlist buttons; off never starts a checkout', () => {
  assert.deepEqual(checkoutLinks({}), {});
  assert.deepEqual(checkoutLinks({ CHECKOUT_MODE: 'off', PAYMENT_LINK_SOLO: '' }), {});
  for (const link of [item, sample]) {
    assert.throws(() => solo(link, 'off'));
    assert.throws(() => checkoutLinks({ PAYMENT_LINK_TEAM: link }));
  }
});

test('Pancake preserves the exact test flag and keeps test and live builds separate', () => {
  assert.equal(solo(sample).solo.href, sample);
  assert.equal(solo(item, 'live').solo.href, item);
  assert.throws(() => solo(item));
  assert.throws(() => solo(sample, 'live'));
  const links = checkoutLinks({ CHECKOUT_MODE: 'test', PAYMENT_LINK_TEAM: sample });
  assert.deepEqual(Object.keys(links), ['team']);
});

test('Only direct product URLs are accepted, without a session, personal data or redirects', () => {
  for (const url of [
    item.replace('https:', 'http:'), item.replace('pancake.', 'someone@pancake.'),
    item.replace('.ai/', '.ai.example.org/'), item.replace('/product/', '/checkout/'),
    item.replace('/product/', '/%2e%2e/product/'), item + '\n', item + '#frag',
    item + '?email=someone', item + '?test=false', sample + '&test=true', sample + '&next=elsewhere'
  ]) {
    for (const mode of ['live', 'test']) assert.throws(() => solo(url, mode));
  }
});

test('Pancake does not turn Free into a paid plan or mix products from different stores', () => {
  assert.throws(() => checkoutLinks({ CHECKOUT_MODE: 'test', PAYMENT_LINK_FREE: sample }));
  const pair = { CHECKOUT_MODE: 'test', PAYMENT_LINK_SOLO: sample };
  assert.throws(() => checkoutLinks({ ...pair, PAYMENT_LINK_FREE: 'https://buy.stripe.com/test_example' }), /mix payment providers/);
  assert.throws(() => checkoutLinks({ ...pair, PAYMENT_LINK_TEAM: 'https://buy.stripe.com/test_example' }), /mix payment providers/);
  assert.throws(() => checkoutLinks({ ...pair, PAYMENT_LINK_TEAM: sample }));
  assert.throws(() => checkoutLinks({ ...pair, PAYMENT_LINK_TEAM: sample.replace('example-lab', 'other') }));
  const team = sample.replace('PROD_example', 'PROD_team');
  assert.equal(checkoutLinks({ ...pair, PAYMENT_LINK_TEAM: team }).team.href, team);
});

test('Legacy Stripe URLs remain mode-checked', () => {
  const old = 'https://buy.stripe.com/test_example';
  assert.equal(solo(old).solo.href, old);
  assert.throws(() => solo(old, 'live'));
  assert.throws(() => solo(old + '?test=true'));
});
