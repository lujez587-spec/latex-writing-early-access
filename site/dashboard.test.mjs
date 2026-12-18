import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { promisify } from 'node:util'
import { readReportRows, renderDashboard, reportPeriod, reportQuery } from './analytics/dashboard-core.mjs'

const run = promisify(execFile)
const period = reportPeriod(new Date('2026-12-15T09:37:00.000Z'))
const old = '2026-11-17'
const firstDay = '2026-11-18'
const current = '2026-12-15'
const future = '2026-12-16'
const rawContact = 'person-sensitive@example.invalid'
const rawChannel = 'campaign-owner-sensitive@example.invalid'
const salt = '1'.repeat(32)
const verifier = 'f'.repeat(64)
const sessionHash = id => String(id).padStart(64, 'a')

async function loadSchema(names) {
  const files = await Promise.all(names.map(name => readFile(new URL(`./analytics/${name}.sql`, import.meta.url), 'utf8')))
  return files.join('\n')
}

const [eventSchema, listSchema] = await Promise.all([
  loadSchema(['schema', 'solo-reach', 'referral-visits']),
  loadSchema(['waitlist', 'accounts', 'subscription', 'solo-payments', 'account-referrals']),
])

function fixture(seed) {
  const events = new DatabaseSync(':memory:')
  const list = new DatabaseSync(':memory:')
  events.exec(eventSchema)
  list.exec(listSchema)
  if (seed) seed(events, list)
  return { events, list }
}

async function query(events, list, cohort = 'live') {
  const [eventSql, listSql] = await Promise.all(['events', 'list'].map(database => reportQuery(database, cohort, period)))
  return {
    cohort,
    period,
    eventRows: events.prepare(eventSql).all(),
    listRows: list.prepare(listSql).all(),
  }
}

function seed(events, list) {
  const action = events.prepare(`
    INSERT OR IGNORE INTO journey_events(day,cohort,session_hash,seq,entry,device,channel,campaign,step,plan,value)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)
  `)
  function journey(id, steps, options = {}) {
    const {
      day = current, cohort = 'live', entry = 'homepage', device = 'phone', channel = 'google', campaign = '',
    } = options
    for (const [seq, step, plan = '', value = '', actionDay = day] of [...steps].reverse()) {
      action.run(actionDay, cohort, sessionHash(id), seq, entry, device, channel, campaign, step, plan, value)
    }
  }
  journey(1, [
    [1, 'visit'], [2, 'chooser_view'], [3, 'open_editor', '', 'blank'],
    [4, 'editor_ready'], [5, 'first_edit'], [6, 'pdf_ready', '', '', '2026-11-19'],
    [7, 'pdf_download', '', '', '2026-11-19'], [8, 'source_download', '', '', '2026-11-19'],
    [9, 'pricing_view', '', '', '2026-11-19'], [10, 'plan_click', 'solo', '', '2026-11-19'],
    [11, 'paid_intent', 'solo', '', '2026-11-19'], [12, 'payment_link_click', 'solo', '', '2026-11-19'],
    [13, 'feedback', '', 'useful', '2026-11-19'],
  ], { day: firstDay, campaign: 'launch' })
  journey(1, [[20, 'first_edit']], { day: firstDay })

  journey(2, [
    [1, 'visit'], [2, 'start_writing'], [3, 'open_editor', '', 'template'], [4, 'chooser_view'],
    [5, 'editor_ready'], [6, 'signup_view'], [7, 'signup_complete'], [8, 'first_edit'], [9, 'pdf_ready'],
    [10, 'pricing_view'], [11, 'paid_intent', 'team'], [12, 'plan_click', 'team'], [13, 'plan_click', 'solo'],
    [14, 'compile_error'],
  ], { channel: 'reddit', device: 'desktop', entry: 'guide', campaign: 'camp99' })

  journey(3, [
    [1, 'visit'], [2, 'chooser_view'], [3, 'open_editor', '', 'import'], [4, 'editor_ready'],
    [5, 'signup_complete'], [6, 'first_edit'], [7, 'compile_error'], [8, 'private_inquiry', 'private'],
    [9, 'login_complete'], [10, 'waitlist_submit', 'hosted-free'], [11, 'import_attempt'],
    [12, 'import_error'], [13, 'import_preview'], [14, 'pdf_ready', '', '', future],
  ], { channel: rawChannel, campaign: rawChannel, device: 'tablet', entry: 'writer' })

  journey(4, [[1, 'visit'], [2, 'pricing_view'], [3, 'plan_click', 'team'], [4, 'paid_intent', 'team']],
    { cohort: 'test', channel: 'github' })
  journey(5, [[1, 'visit'], [2, 'pricing_view', '', '', current]], { day: old })
  journey(6, [[2, 'chooser_view'], [3, 'pricing_view'], [4, 'plan_click', 'solo'], [5, 'paid_intent', 'solo']])
  journey(7, [[1, 'visit'], [2, 'pricing_view']], { day: future })

  const account = list.prepare(`
    INSERT INTO account_users(id,cohort,email,salt,verifier,created_at) VALUES(?,?,?,?,?,?)
  `)
  account.run('internal-person-id', 'live', rawContact, salt, verifier, current + ' 08:00:00')
  account.run('historic-person-id', 'live', 'historic@example.invalid', salt, verifier, old + ' 23:59:59')
  account.run('test-person-id', 'test', rawContact, salt, verifier, current + ' 08:00:00')

  const request = list.prepare(`
    INSERT OR IGNORE INTO requests(cohort,email,kind,plan,source,created_at) VALUES(?,?,?,?,?,?)
  `)
  const beta = 'beta@example.invalid'
  const gamma = 'gamma@example.invalid'
  request.run('live', rawContact, 'waitlist', 'solo', 'homepage', old + ' 08:00:00')
  request.run('live', rawContact.toUpperCase(), 'waitlist', 'team', 'homepage', current + ' 08:00:00')
  request.run('live', beta, 'waitlist', 'team', 'homepage', firstDay + ' 00:00:00')
  request.run('live', beta, 'private-inquiry', 'private', 'homepage', current + ' 08:00:00')
  request.run('live', gamma, 'private-inquiry', 'private', 'homepage', current + ' 08:00:00')
  request.run('live', 'future@example.invalid', 'waitlist', 'team', 'homepage', future + ' 00:00:00')
  request.run('test', rawContact, 'waitlist', 'team', 'homepage', current + ' 08:00:00')

  const lead = list.prepare(`
    INSERT OR IGNORE INTO lead_signals(cohort,email,signal,plan,channel,campaign,heard_from,created_at)
    VALUES(?,?,?,?,?,?,?,?)
  `)
  lead.run('live', rawContact, 'paid-intent', 'solo', 'google', 'launch', 'search', firstDay + ' 00:00:00')
  lead.run('live', rawContact.toUpperCase(), 'paid-intent', 'team', 'reddit', 'camp01', 'reddit', current + ' 08:00:00')
  lead.run('live', rawContact.toUpperCase(), 'paid-intent', 'solo', 'youtube', 'camp02', 'social', current + ' 08:00:00')
  lead.run('live', beta, 'paid-intent', 'team', rawChannel, rawChannel, rawChannel, current + ' 08:00:00')
  lead.run('live', beta, 'private-inquiry', 'private', 'direct', '', 'community', current + ' 08:00:00')
  lead.run('live', gamma, 'private-inquiry', 'private', 'github', 'camp02', 'friend', current + ' 08:00:00')
  lead.run('test', rawContact, 'paid-intent', 'solo', 'github', 'beta', 'github', current + ' 08:00:00')
}

test('session funnels require ordered steps, keep registration optional and use UTC entry day', async () => {
  const { events, list } = fixture(seed)
  const { eventRows } = await query(events, list)
  const get = readReportRows('events', eventRows, period)
  const total = metric => get('summary', '', metric)
  assert.deepEqual(period.days.slice(0, 1), [firstDay])
  assert.equal(period.days.length, 28)
  assert.deepEqual([
    total('visit'), total('chooser_view'), total('open_editor'), total('editor_ready'),
    total('first_edit'), total('pdf_ready'), total('pdf_download'),
  ], [3, 3, 2, 2, 2, 1, 1])
  assert.deepEqual([
    total('start_writing'), total('signup_view'), total('signup_complete'), total('signup_without_view'),
    total('login_complete'), total('compile_error'), total('source_download'),
  ], [1, 1, 1, 1, 1, 1, 1])
  assert.deepEqual([
    total('pricing_view'), total('plan_click'), total('paid_intent'), total('private_inquiry'),
    total('payment_link_click'), total('waitlist_submit'), total('pricing_after_pdf'), total('intent_after_pdf'),
  ], [2, 2, 1, 1, 1, 1, 1, 1])
  assert.equal(get('plan', 'solo', 'plan_click'), 2)
  assert.equal(get('plan', 'solo', 'paid_intent'), 1)
  assert.equal(get('plan', 'team', 'paid_intent'), 0)
  assert.equal(get('editor_mode', 'blank', 'open_editor'), 1)
  assert.equal(get('editor_mode', 'template', 'open_editor'), 0)
  assert.equal(get('day', firstDay, 'pdf_ready'), 1)
  assert.equal(get('day', '2026-11-19', 'pdf_ready'), 0)
  assert.equal(get('channel', 'other', 'visit'), 1)
  assert.equal(get('device', 'tablet', 'first_edit'), 1)
  assert.equal(get('campaign', 'camp99', 'visit'), 1)
  assert.equal(get('feedback', 'useful', 'feedback'), 1)
  assert.deepEqual([total('import_attempt'), total('import_preview'), total('import_error')], [1, 1, 1])
  events.close()
  list.close()
})

test('lead counts distinguish accounts, candidates, consultations, firm intent and self-reported sources', async () => {
  const { events, list } = fixture(seed)
  const { listRows } = await query(events, list)
  const get = readReportRows('list', listRows, period)
  assert.equal(get('account', '', 'registered'), 1)
  assert.equal(get('request', 'waitlist', 'all_time'), 2)
  assert.equal(get('request', 'waitlist', 'in_window'), 1)
  assert.equal(get('request', 'private-inquiry', 'all_time'), 2)
  assert.equal(get('intent', '', 'confirmed'), 2)
  assert.equal(get('intent', '', 'all_leads'), 3)
  assert.equal(get('intent_plan', 'solo', 'confirmed'), 1)
  assert.equal(get('intent_plan', 'team', 'confirmed'), 2)
  assert.equal(get('intent_channel', 'google', 'confirmed'), 1)
  assert.equal(get('intent_channel', 'other', 'confirmed'), 1)
  assert.equal(get('intent_channel', 'reddit', 'confirmed'), 0)
  assert.equal(get('intent_campaign', '', 'confirmed'), 1)
  assert.equal(get('intent_campaign', 'launch', 'confirmed'), 1)
  assert.equal(get('heard_from', 'search', 'responses'), 1)
  assert.equal(get('heard_from', 'community', 'responses'), 1)
  assert.equal(get('heard_from', 'friend', 'responses'), 1)
  assert.equal(get('heard_from', 'reddit', 'responses'), 0)
  events.close()
  list.close()
})

test('Solo compares browsers across days and accounts by first-payment date, with separate test and unassigned rows', async t => {
  const { events, list } = fixture()
  t.after(() => {
    events.close()
    list.close()
  })
  const activity = events.prepare('INSERT INTO solo_reach(day,cohort,source,visitor_hash,clicked,opened) VALUES(?,?,?,?,?,?)')
  activity.run(firstDay, 'live', 'pricing', sessionHash(11), 1, 0)
  activity.run(current, 'live', 'pricing', sessionHash(11), 1, 1)
  activity.run(current, 'live', 'pricing', sessionHash(12), 0, 0)
  activity.run(current, 'live', 'export', sessionHash(11), 1, 1)
  activity.run(old, 'live', 'export', sessionHash(13), 1, 1)
  activity.run(future, 'live', 'export', sessionHash(14), 1, 1)
  activity.run(current, 'test', 'pricing', sessionHash(12), 1, 0)

  const user = list.prepare("INSERT INTO account_users(id,cohort,email,salt,verifier) VALUES(?,'live',?,?,?)")
  const subscription = list.prepare("INSERT INTO solo_subscriptions(scope,user_id,buyer,reference) VALUES('prod/solo',?,?,?)")
  const payment = list.prepare(`
    INSERT INTO solo_first_payments(reference,payment_id,order_id,paid_at,source,reversed)
    VALUES(?,?,?,unixepoch(?),?,?)
  `)
  function firstPayment(id, date, source, reversed) {
    const owner = `solo-private-user-${id}`
    const reference = `solo-private-reference-${id}`
    user.run(owner, `solo-${id}@example.invalid`, salt, verifier)
    subscription.run(owner, `solo-private-buyer-${id}`, reference)
    payment.run(reference, `solo-private-payment-${id}`, `solo-private-order-${id}`, date, source, reversed)
  }
  firstPayment(1, firstDay + ' 00:00:00', 'pricing', 1)
  firstPayment(2, current + ' 08:00:00', 'pricing', 0)
  firstPayment(3, current + ' 08:00:00', 'unknown', 1)
  firstPayment(4, old + ' 23:59:59', 'pricing', 1)
  firstPayment(5, future + ' 00:00:00', 'export', 1)

  const live = await query(events, list)
  const qa = await query(events, list, 'test')
  const liveEvents = readReportRows('events', live.eventRows, period)
  const qaEvents = readReportRows('events', qa.eventRows, period)
  const liveList = readReportRows('list', live.listRows, period)
  const activityMetrics = ['reached', 'clicked', 'opened']
  assert.deepEqual(activityMetrics.map(metric => liveEvents('solo_reach', 'pricing', metric)), [2, 1, 1])
  assert.deepEqual(activityMetrics.map(metric => liveEvents('solo_reach', 'export', metric)), [1, 1, 1])
  assert.deepEqual(activityMetrics.map(metric => qaEvents('solo_reach', 'pricing', metric)), [1, 1, 0])
  assert.deepEqual(activityMetrics.map(metric => qaEvents('solo_reach', 'export', metric)), [0, 0, 0])
  const paymentMetrics = ['paid', 'reversed']
  assert.deepEqual(paymentMetrics.map(metric => liveList('solo_sales', 'pricing', metric)), [2, 1])
  assert.deepEqual(paymentMetrics.map(metric => liveList('solo_sales', 'export', metric)), [0, 0])
  assert.deepEqual(paymentMetrics.map(metric => liveList('solo_sales', 'unknown', metric)), [1, 1])
  assert.ok(!qa.listRows.some(row => row.group_type === 'solo_sales'))

  const liveReport = renderDashboard(live)
  const qaReport = renderDashboard(qa)
  assert.match(liveReport, /价格页<\/th><td data-label="触达浏览器">2<\/td>.*点击率">50%<\/td>.*点击到首付（约）">200%<\/td>/)
  assert.match(liveReport, /未归因<\/th>.*点击率">—<\/td>.*首付账号">1<\/td>.*后续全额退款或拒付">1<\/td>/)
  assert.match(qaReport, /价格页<\/th><td data-label="触达浏览器">1<\/td>.*取得收银台地址的浏览器">0<\/td>/)
  assert.doesNotMatch(qaReport, /首付账号|未归因|点击到首付/)
  for (const output of [JSON.stringify(live.eventRows), JSON.stringify(live.listRows), liveReport, qaReport]) {
    assert.doesNotMatch(output, /solo-private-|@example\.invalid/)
    assert.ok(!output.includes(sessionHash(11)))
  }
})

test('site attribution counts each browser once across days and once per entry, keeping missing and test origins separate', async t => {
  const { events, list } = fixture()
  t.after(() => { events.close(); list.close() })
  const visit = events.prepare('INSERT INTO referral_visits(day,cohort,visitor_hash,site) VALUES(?,?,?,?)')
  const reach = events.prepare('INSERT INTO solo_reach(day,cohort,source,visitor_hash,clicked,opened) VALUES(?,?,?,?,?,?)')
  visit.run(firstDay, 'live', sessionHash(1), 'reddit.com')
  visit.run(current, 'live', sessionHash(1), 'reddit.com')
  visit.run(firstDay, 'live', sessionHash(2), 'reddit.com')
  visit.run(current, 'live', sessionHash(3), 'direct')
  visit.run(current, 'live', sessionHash(4), 'unknown')
  visit.run(old, 'live', sessionHash(5), 'github.com')
  visit.run(future, 'live', sessionHash(6), 'github.com')
  visit.run(current, 'test', sessionHash(1), 'bbc.co.uk')
  visit.run(current, 'test', sessionHash(7), 'bbc.co.uk')
  reach.run(firstDay, 'live', 'pricing', sessionHash(1), 1, 0)
  reach.run(current, 'live', 'pricing', sessionHash(1), 1, 1)
  reach.run(current, 'live', 'export', sessionHash(1), 1, 0)
  reach.run(current, 'live', 'pricing', sessionHash(2), 0, 0)
  reach.run(current, 'live', 'pricing', sessionHash(4), 1, 0)
  reach.run(current, 'live', 'pricing', sessionHash(7), 1, 1)
  reach.run(current, 'test', 'export', sessionHash(1), 1, 1)
  const live = await query(events, list)
  const get = readReportRows('events', live.eventRows, period)
  const metrics = (site, source) => ['reached', 'clicked', 'opened'].map(key => get('site_' + source, site, key))
  assert.deepEqual(['reddit.com', 'direct', 'unknown'].map(site => get('site', site, 'visitors')), [2, 1, 1])
  assert.deepEqual(metrics('reddit.com', 'pricing'), [2, 1, 1])
  assert.deepEqual(metrics('reddit.com', 'export'), [1, 1, 0])
  assert.deepEqual(metrics('unknown', 'pricing'), [2, 2, 1])
  assert.equal(get('solo_reach', 'pricing', 'reached'), 4)
  assert.doesNotMatch(JSON.stringify(live.eventRows), /bbc\.co\.uk|github\.com/)
  const qa = await query(events, list, 'test')
  const qaGet = readReportRows('events', qa.eventRows, period)
  assert.equal(qaGet('site', 'bbc.co.uk', 'visitors'), 2)
  assert.equal(qaGet('site_export', 'bbc.co.uk', 'opened'), 1)
  assert.doesNotMatch(renderDashboard(qa), /reddit\.com|首付账号/)
  assert.match(renderDashboard(live), /reddit\.com<\/th><td data-label="入口">价格页<\/td><td data-label="曝光浏览器">2<\/td><td data-label="点击浏览器">1<\/td><td data-label="取得收银台链接的浏览器">1<\/td>/)
})

test('first payments follow the registration origin across devices and scopes, separately from signup dates', async t => {
  const { events, list } = fixture()
  t.after(() => { events.close(); list.close() })
  const visit = events.prepare("INSERT INTO referral_visits(day,cohort,visitor_hash,site) VALUES(?,'live',?,'reddit.com')")
  for (const id of [1, 2, 3, 4]) visit.run(current, sessionHash(id))
  const user = list.prepare('INSERT INTO account_users(id,cohort,email,salt,verifier,created_at) VALUES(?,?,?,?,?,?)')
  const origin = list.prepare('INSERT INTO account_referrals(user_id,site) VALUES(?,?)')
  const subscription = list.prepare('INSERT INTO solo_subscriptions(scope,user_id,buyer,reference) VALUES(?,?,?,?)')
  const payment = list.prepare(`INSERT INTO solo_first_payments(reference,payment_id,order_id,paid_at,source,reversed)
    VALUES(?,?,?,unixepoch(?),?,?)`)
  function signup(id, day, site, cohort = 'live') {
    user.run(id, cohort, id + '@example.invalid', salt, verifier, day + ' 00:00:00')
    if (site) origin.run(id, site)
  }
  function pay(id, day, source, reversed = 0, scope = 'prod/solo') {
    const ref = id + '-' + scope
    subscription.run(scope, id, 'buyer-' + ref, ref)
    payment.run(ref, 'payment-' + ref, 'order-' + ref, day + ' 00:00:00', source, reversed)
  }
  signup('person-new', firstDay, 'reddit.com')
  signup('person-prior', old, 'reddit.com')
  signup('person-legacy', current, null)
  signup('person-cross-device', old, 'github.com')
  signup('person-repeat', old, 'other')
  signup('person-qa', current, 'example.com', 'test')
  pay('person-new', firstDay, 'pricing', 1)
  pay('person-new', current, 'export', 0, 'prod/second')
  pay('person-prior', current, 'unknown')
  pay('person-legacy', current, 'export')
  pay('person-cross-device', current, 'pricing')
  pay('person-repeat', old, 'pricing')
  pay('person-repeat', current, 'export', 1, 'prod/second')
  pay('person-qa', current, 'pricing')
  pay('person-new', old, 'pricing', 0, 'test/solo')
  const live = await query(events, list)
  const get = readReportRows('list', live.listRows, period)
  assert.equal(get('account', '', 'registered'), 2)
  assert.equal(get('site', 'reddit.com', 'registered'), 1)
  assert.equal(get('site', 'unknown', 'registered'), 1)
  assert.equal(get('site_pricing', 'reddit.com', 'reversed'), 1)
  assert.equal(get('site_unknown', 'reddit.com', 'paid'), 1)
  assert.equal(get('site_export', 'reddit.com', 'paid'), 0)
  assert.equal(get('site_export', 'unknown', 'paid'), 1)
  assert.equal(get('site_pricing', 'github.com', 'paid'), 1)
  assert.deepEqual(['pricing', 'export', 'unknown'].map(key => get('solo_sales', key, 'paid')), [2, 1, 1])
  const html = renderDashboard(live)
  assert.match(html, /reddit\.com<\/th>.*访客浏览器">4<\/td>.*新增账号">1<\/td>.*注册 \/ 访客（约）">25%<\/td>.*首付账号">2<\/td>.*首付 \/ 访客（约）">50%<\/td>.*全额退款或拒付">1<\/td>/)
  assert.match(html, /github\.com<\/th>.*首付账号">1<\/td>.*首付 \/ 访客（约）">—<\/td>/)
  assert.match(html, /reddit\.com<\/th><td data-label="入口">入口未知<\/td>.*曝光浏览器">—<\/td>.*首付账号">1<\/td>/)
  for (const output of [html, JSON.stringify(live.listRows), JSON.stringify(live.eventRows)]) {
    assert.doesNotMatch(output, /person-|payment-|\border-|buyer-|@example|example\.com/)
    assert.ok(!output.includes(sessionHash(1)))
  }
  const qa = await query(events, list, 'test')
  assert.equal(readReportRows('list', qa.listRows, period)('site', 'example.com', 'registered'), 1)
  assert.ok(!qa.listRows.some(row => row.metric === 'paid'))
})

test('source labels reject private and hostile values and SQL stays within D1 statement limits', async t => {
  const { events, list } = fixture()
  t.after(() => { events.close(); list.close() })
  events.exec('PRAGMA ignore_check_constraints=ON')
  const visit = events.prepare("INSERT INTO referral_visits(day,cohort,visitor_hash,site) VALUES(?,'live',?,?)")
  const unsafe = [rawContact, 'https://github.com/a?token=private', '<svg/onload=alert(1)>', '127.0.0.1', sessionHash(19)]
  unsafe.forEach((site, i) => visit.run(current, sessionHash(i), site))
  const report = await query(events, list)
  assert.equal(readReportRows('events', report.eventRows, period)('site', 'unknown', 'visitors'), unsafe.length)
  for (const value of unsafe) assert.ok(!JSON.stringify(report.eventRows).includes(value))
  for (const label of [...unsafe, 'private.reddit.com', 'paperharbor.org', 'a'.repeat(121) + '.com']) {
    assert.throws(() => readReportRows('events', [...report.eventRows,
      { group_type: 'site', label, metric: 'visitors', total: 1 }], period), /无效的汇总值/)
    assert.throws(() => readReportRows('list', [...report.listRows,
      { group_type: 'site_pricing', label, metric: 'paid', total: 1 }], period), /无效的汇总值/)
  }
  for (const db of ['events', 'list']) {
    const sql = await reportQuery(db, 'live', period)
    assert.ok(Buffer.byteLength(sql) < 100_000)
    for (const part of sql.split(/^\)/m)) assert.ok((part.match(/UNION ALL/gi) || []).length < 5)
  }
})

test('rendered reports use only anonymous aggregates, validate returned dimensions and keep test isolated', async () => {
  const { events, list } = fixture(seed)
  const live = await query(events, list)
  const qa = await query(events, list, 'test')
  const liveReport = renderDashboard(live)
  const qaReport = renderDashboard(qa)
  for (const report of [JSON.stringify(live.eventRows), JSON.stringify(live.listRows), liveReport, qaReport]) {
    assert.doesNotMatch(report, /@example\.invalid|internal-person-id|historic-person-id|test-person-id/)
    assert.ok(!report.includes(sessionHash(1)))
  }
  assert.doesNotMatch(liveReport, /<script|<(link|img)\b|https?:\/\//)
  assert.match(liveReport, /生产分组.*2026-11-18 至 2026-12-15/)
  assert.match(liveReport, /2 \/ 3 · 66\.7%/)
  assert.match(liveReport, /之后确认付费意向 \/ 生成 PDF<\/dt><dd>1 \/ 1 · 100%/)
  assert.match(liveReport, /付费意向名单 · 自动记录/)
  assert.match(liveReport, /用户主动回答的来源/)
  assert.match(liveReport, /Solo 两个入口的转化/)
  assert.match(liveReport, /选择文件 1 · 成功预览 PDF 1 · 导入或首次预览失败 1/)
  assert.match(qaReport, /测试分组.*2026-11-18 至 2026-12-15/)
  assert.match(qaReport, /门 A 按生产分组判断/)
  assert.doesNotMatch(qaReport, /累计候补 2 条/)
  const qaEvents = readReportRows('events', qa.eventRows, period)
  assert.equal(qaEvents('summary', '', 'visit'), 1)
  assert.equal(qaEvents('summary', '', 'paid_intent'), 1)
  const qaList = readReportRows('list', qa.listRows, period)
  assert.equal(qaList('intent_channel', 'github', 'confirmed'), 1)
  assert.throws(() => readReportRows('events', [...live.eventRows,
    { group_type: 'channel', label: rawChannel, metric: 'visit', total: 1 }], period), /无效的汇总值/)
  assert.throws(() => readReportRows('events', [{ ...live.eventRows[0], email: rawContact }], period), /结构以外/)
  events.close()
  list.close()
})

test('an empty D1 response displays zero counts and no-sample states without fake percentages', async () => {
  const { events, list } = fixture()
  const report = renderDashboard(await query(events, list))
  assert.match(report, /本期暂无访问样本/)
  assert.match(report, /本期暂无明确付费意向名单/)
  assert.match(report, /本期暂无自报来源/)
  assert.match(report, /0 \/ 0 · —/)
  assert.match(report, /点击率">—<\/td>.*点击到首付（约）">—<\/td>/)
  assert.doesNotMatch(report, /NaN|Infinity|0 \/ 0 · 0%/)
  events.close()
  list.close()
})

test('Wrangler-compatible local stub verifies CLI database selection, test flag and protected HTML export', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'paperharbor-dashboard-test-'))
  try {
    const outfile = join(directory, 'report.html')
    const stub = join(directory, 'wrangler.js')
    await writeFile(stub, `const assert = require('node:assert/strict');
      const { DatabaseSync } = require('node:sqlite');
      const [d1, execute, database, remote, json, envFlag, envFile, command, sql] = process.argv.slice(2);
      assert.deepEqual([d1, execute, remote, json, envFlag, envFile, command],
        ['d1','execute','--remote','--json','--env-file',require('node:os').devNull,'--command']);
      assert.equal(process.env.WRANGLER_SEND_METRICS, 'false');
      assert(!sql.startsWith('-'));
      assert.match(sql, /cohort = 'test'/);
      const db = new DatabaseSync(':memory:');
      if (database === 'paperharbor-events') db.exec(${JSON.stringify(eventSchema)});
      else if (database === 'paperharbor-waitlist') db.exec(${JSON.stringify(listSchema)});
      else process.exit(1);
      console.log(JSON.stringify([{ success: true, results: db.prepare(sql).all() }]));
      db.close();
    `)
    const { stdout } = await run(process.execPath, ['analytics/dashboard.mjs', '--out', outfile, '--test'], {
      env: { ...process.env, WRANGLER_BIN: stub },
      cwd: new URL('.', import.meta.url),
    })
    assert.match(stdout, /私有报表已生成/)
    assert.equal((await stat(outfile)).mode & 0o777, 0o600)
    assert.match(await readFile(outfile, 'utf8'), /测试分组/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
