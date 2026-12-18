import { readFile } from 'node:fs/promises'
import { isSiteLabel } from '../referral.js'

const channels = {
  direct: '直接访问', google: 'Google', bing: 'Bing', search: '其他搜索', reddit: 'Reddit',
  github: 'GitHub', producthunt: 'Product Hunt', hackernews: 'Hacker News', x: 'X',
  linkedin: 'LinkedIn', youtube: 'YouTube', wechat: '微信', zhihu: '知乎',
  xiaohongshu: '小红书', bilibili: '哔哩哔哩', directory: '目录网站', email: '邮件',
  chatgpt: 'ChatGPT', ai: '其他 AI', community: '社群', friend: '朋友推荐', other: '其他渠道',
}
const campaigns = [
  'launch', 'beta', 'guide', 'template',
  ...Array.from({ length: 99 }, (_, i) => 'camp' + String(i + 1).padStart(2, '0')),
]
const heardFrom = {
  search: '搜索引擎', ai: 'AI 工具', github: 'GitHub', reddit: 'Reddit', social: '社交媒体',
  community: '社群', directory: '目录网站', friend: '朋友推荐', other: '其他',
}
const plans = {
  'self-hosted': '自托管', 'hosted-free': '免费写作', solo: 'Solo 云备份 · $7/月',
  team: '团队托管 · $12/人/月', private: '私有部署',
}
const soloEntries = { pricing: '价格页', export: '首次导出后' }
const siteNames = { direct: '直接访问或无引荐信息', other: '其他来源', unknown: '来源未知' }
const reachMetrics = ['reached', 'clicked', 'opened']
const saleMetrics = ['paid', 'reversed']
const devices = { desktop: '电脑', tablet: '平板', phone: '手机', other: '其他设备' }
const entries = { homepage: '首页', guide: '选型指南', writer: '编辑器', other: '其他入口' }
const modes = { blank: '空白论文', template: '使用模板', import: '导入项目', other: '其他方式' }
const feedback = { useful: '觉得有用', compile: '编译问题', import: '导入问题', layout: '布局问题', other: '其他反馈' }

const stages = {
  visit: '进站', chooser_view: '查看写作选项', open_editor: '打开编辑器', editor_ready: '编辑器可用',
  first_edit: '首次编辑', pdf_ready: '生成 PDF', pdf_download: '点击下载 PDF',
}
const summaryMetrics = [
  ...Object.keys(stages),
  'start_writing', 'source_download', 'compile_error', 'signup_view', 'signup_complete',
  'import_attempt', 'import_preview', 'import_error',
  'signup_without_view', 'login_complete', 'pricing_view', 'plan_click', 'paid_intent',
  'pricing_after_pdf', 'intent_after_pdf', 'waitlist_submit', 'private_inquiry', 'payment_link_click', 'feedback',
]
const breakdownMetrics = ['visit', 'first_edit', 'pdf_ready', 'pricing_view', 'paid_intent']
const summaryKey = ''

const formatNumber = new Intl.NumberFormat('zh-CN')
const formatPercent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const formatDateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short',
})
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const dateStamp = date => date.toISOString().slice(0, 10)

export function reportPeriod(now = new Date()) {
  const end = dateStamp(now)
  const days = Array.from({ length: 28 }, (_, i) => {
    const date = new Date(end + 'T00:00:00Z')
    date.setUTCDate(date.getUTCDate() - (27 - i))
    return dateStamp(date)
  })
  return { start: days[0], end, days, generatedAt: now }
}

export async function reportQuery(database, cohort, { start, end }) {
  if (!['events', 'list'].includes(database) || !['live', 'test'].includes(cohort) ||
      !datePattern.test(start) || !datePattern.test(end)) {
    throw new Error('报表查询参数无效。')
  }
  const literals = values => values.map(value => `'${value}'`).join(', ')
  const values = {
    COHORT: cohort, START: start, END: end, CHANNELS: literals(Object.keys(channels)),
    CAMPAIGNS: literals(campaigns), PLANS: literals(Object.keys(plans)),
    HEARD_FROM: literals(Object.keys(heardFrom)),
    // Keep URLs, IPs, contact strings and IDs out of the D1 result. Recheck
    // the exact registrable domain against the shared parser before rendering.
    SITE: `CASE WHEN site IN ('direct','other','unknown') THEN site
      WHEN typeof(site) = 'text' AND length(CAST(site AS BLOB)) BETWEEN 4 AND 120
        AND instr(site, char(0)) = 0 AND site NOT GLOB '*[^a-z0-9.-]*'
        AND site GLOB '[a-z0-9]*.[a-z]*[a-z0-9]' AND site NOT GLOB '*..*'
        AND site NOT GLOB '*.-*' AND site NOT GLOB '*-.*'
      THEN site ELSE 'unknown' END`,
  }
  let template
  try {
    template = await readFile(new URL(`./dashboard-${database}.sql`, import.meta.url), 'utf8')
  } catch {
    throw new Error('无法加载报表 SQL。')
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error('报表查询配置无效。')
    return values[key]
  })
}

function rules(period) {
  return {
    events: {
      summary: [[summaryKey], summaryMetrics],
      day: [period.days, breakdownMetrics],
      channel: [Object.keys(channels), breakdownMetrics],
      campaign: [campaigns, breakdownMetrics],
      device: [Object.keys(devices), breakdownMetrics],
      entry: [Object.keys(entries), breakdownMetrics],
      plan: [Object.keys(plans), ['plan_click', 'paid_intent']],
      editor_mode: [Object.keys(modes), ['open_editor']],
      feedback: [Object.keys(feedback), ['feedback']],
      solo_reach: [Object.keys(soloEntries), reachMetrics],
      site: [isSiteLabel, ['visitors']],
      site_pricing: [isSiteLabel, reachMetrics],
      site_export: [isSiteLabel, reachMetrics],
    },
    list: {
      account: [[summaryKey], ['registered']],
      request: [['waitlist', 'private-inquiry'], ['all_time', 'in_window']],
      intent: [[summaryKey], ['confirmed', 'all_leads']],
      intent_plan: [['solo', 'team'], ['confirmed']],
      intent_channel: [Object.keys(channels), ['confirmed']],
      intent_campaign: [['', ...campaigns], ['confirmed']],
      heard_from: [Object.keys(heardFrom), ['responses']],
      solo_sales: [[...Object.keys(soloEntries), 'unknown'], [...saleMetrics, 'unmatched']],
      site: [isSiteLabel, ['registered']],
      site_pricing: [isSiteLabel, saleMetrics],
      site_export: [isSiteLabel, saleMetrics],
      site_unknown: [isSiteLabel, saleMetrics],
    },
  }
}

export function readReportRows(database, rows, period) {
  const schema = rules(period)[database]
  if (!schema || !Array.isArray(rows)) throw new Error('数据库没有返回报表汇总。')
  const result = new Map()
  const sites = new Set()
  for (const row of rows) {
    if (!row || Object.keys(row).length !== 4 || !Object.hasOwn(schema, row.group_type)) {
      throw new Error('数据库返回了报表结构以外的数据。')
    }
    const { group_type, label, metric, total } = row
    const [labels, metrics] = schema[group_type]
    const validLabel = labels === isSiteLabel ? typeof label === 'string' && isSiteLabel(label) : labels.includes(label)
    if (!validLabel || !metrics.includes(metric) || !Number.isSafeInteger(total) || total < 0) {
      throw new Error('数据库返回了无效的汇总值。')
    }
    const key = [group_type, label, metric].join('|')
    if (result.has(key)) throw new Error('数据库重复返回了同一个汇总。')
    result.set(key, total)
    if (labels === isSiteLabel) sites.add(label)
  }
  const requiredKeys = database === 'events' ? summaryMetrics.map(metric => `summary||${metric}`)
    : ['account||registered', 'intent||confirmed', 'intent||all_leads']
  if (requiredKeys.some(key => !result.has(key))) {
    throw new Error('数据库返回的报表汇总不完整。')
  }
  const get = (group, label, metric) => result.get([group, label, metric].join('|')) ?? 0
  get.sites = sites
  return get
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c])
const number = count => formatNumber.format(count)
const percent = (count, base) => base ? formatPercent.format(count / base) : '—'
const fraction = (count, base) => `${number(count)} / ${number(base)} · ${percent(count, base)}`
const empty = message => `<p class="empty">${message}</p>`

function bars(rows, base) {
  return `<ol class="bars">${rows.map(({ key, label, count, denominator }) => `
    <li data-step="${key}">
      <div class="bar-label"><strong>${label}</strong><span>${fraction(count, denominator)}</span></div>
      <div class="bar-track" aria-hidden="true"><div class="bar-fill" style="--width:${base ? count / base * 100 : 0}%"></div></div>
    </li>`).join('')}</ol>`
}

function stats(rows) {
  return `<dl class="stats">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`
}

function table(headings, rows, noRows) {
  if (!rows.length) return empty(noRows)
  return `<div class="table-wrap"><table><thead><tr>${headings.map(heading => `<th scope="col">${heading}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(([label, ...values]) => `<tr><th scope="row">${escapeHtml(label)}</th>${values.map((value, index) =>
      `<td data-label="${headings[index + 1]}">${value}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}

function soloFunnel(event, list, live) {
  const headings = ['入口', '触达浏览器', '点击浏览器', '取得收银台地址的浏览器', '点击率']
  const rows = Object.entries(soloEntries).map(([source, label]) => {
    const reached = event('solo_reach', source, 'reached')
    const clicked = event('solo_reach', source, 'clicked')
    const opened = event('solo_reach', source, 'opened')
    const activity = [label, number(reached), number(clicked), number(opened), percent(clicked, reached)]
    if (!live) return activity
    const paid = list('solo_sales', source, 'paid')
    const reversed = list('solo_sales', source, 'reversed')
    return [...activity, number(paid), number(reversed), percent(paid, clicked)]
  })
  if (live) {
    headings.push('首付账号', '后续全额退款或拒付', '点击到首付（约）')
    rows.push(['未归因', '—', '—', '—', '—',
      number(list('solo_sales', 'unknown', 'paid')), number(list('solo_sales', 'unknown', 'reversed')), '—'])
  }
  const pending=Object.keys(soloEntries).reduce((n,s)=>n+list('solo_sales',s,'unmatched'),0)
  return `<section aria-labelledby="solo-title">
    <h2 id="solo-title">Solo 两个入口的转化</h2>
    <p class="muted">从 2026 年 12 月 18 日接入时起统计。之前的点击无法按入口拆分。</p>
    ${table(headings, rows, '')}
    ${live&&pending?`<p>本期有 ${number(pending)} 个已付款账号有明确入口，但 PVUV 尚未确认关联。核账时以本站记录和 Waffo 为准。</p>`:''}
    <p>触达和点击按浏览器去重。首次付款按账号去重，续费不重复计入。</p>
    <details><summary>统计口径和差异</summary>
    <p>按钮可见至少一半并持续 1 秒，或直接点击，才计入触达。浏览器标识每 28 天更新。取得收银台地址表示系统已返回链接，不能确认用户已加载收银台。</p>
    ${live ? `<p>优先按付款时间统计，缺少时间时用首次核实的 UTC 日期。后续全额退款或拒付单列在原记录下，未归因单列。点击到首付用本期首次付款账号数除以本期点击浏览器数，跨设备或跨期可能使该比率超过 100%。</p>`
    : '<p class="muted">销售数据仅在生产分组显示。</p>'}
    </details>
  </section>`
}

function referralFunnel(event, list, live) {
  const sites = [...new Set([...event.sites, ...list.sites])].map(site => {
    const entries = Object.keys(soloEntries).concat('unknown').map(source => {
      const group = 'site_' + source
      return {
        source, reached: event(group, site, 'reached'), clicked: event(group, site, 'clicked'),
        opened: event(group, site, 'opened'), paid: list(group, site, 'paid'), reversed: list(group, site, 'reversed'),
      }
    })
    return {
      label: siteNames[site] ?? site, visitors: event('site', site, 'visitors'),
      registered: list('site', site, 'registered'), entries,
      paid: entries.reduce((sum, row) => sum + row.paid, 0),
      reversed: entries.reduce((sum, row) => sum + row.reversed, 0),
      rate: (count, base) => site === 'unknown' ? '—' : percent(count, base),
    }
  }).sort((a, b) => b.visitors - a.visitors || b.registered - a.registered || a.label.localeCompare(b.label))

  const headings = ['首次来源网站', '访客浏览器', '新增账号', '注册 / 访客（约）']
  if (live) headings.push('首付账号', '首付 / 访客（约）', '全额退款或拒付')
  const rows = sites.map(({ label, visitors, registered, paid, reversed, rate }) => {
    const row = [label, number(visitors), number(registered), rate(registered, visitors)]
    if (live) row.push(number(paid), rate(paid, visitors), number(reversed))
    return row
  })
  const entryHeadings = ['首次来源网站', '入口', '曝光浏览器', '点击浏览器', '取得收银台链接的浏览器']
  if (live) entryHeadings.push('首付账号', '点击到首付（约）')
  const entryRows = sites.flatMap(({ label, entries, rate }) =>
    entries.filter(row => row.reached || (live && row.paid)).map(({ source, reached, clicked, opened, paid }) => {
      const activity = source === 'unknown' ? ['—', '—', '—'] : [number(reached), number(clicked), number(opened)]
      const row = [label, soloEntries[source] ?? '入口未知', ...activity]
      if (live) row.push(number(paid), rate(paid, clicked))
      return row
    }))
  return `<section aria-labelledby="referral-title">
    <h2 id="referral-title">各来源网站的转化</h2>
    <p>按首次记录的来源网站归类。访客按浏览器去重，新增账号按注册日统计。来源记录启用前的访客无法补计，缺少来源的账号单列。</p>
    ${table(headings, rows, '本期暂无来源数据。')}
    ${live ? '<p>首付按首次付款日统计，跨设备付款仍归到注册时的来源网站。首付包含后续全额退款或拒付的账号，最后一列单列其中的数量。</p>' : ''}
    <p class="muted">比率用本期账号数除以本期浏览器数。两者独立统计，跨期或跨设备时可能超过 100%。来源未知或分母为零时不算比率。</p>
    <details><summary>按网站查看价格页和首次导出后的表现</summary>
      ${table(entryHeadings, entryRows, '本期暂无入口数据。')}
      <p class="muted">同一浏览器在每个入口各计一次，两个入口不可相加。取得链接只表示系统返回了收银台地址。仅展示有记录的组合。</p>
    </details>
  </section>`
}

function breakdown(get, group, labels, firstHeading) {
  const rows = Object.entries(labels).map(([key, label]) => ({
    label,
    visits: get(group, key, 'visit'),
    edited: get(group, key, 'first_edit'),
    pdfs: get(group, key, 'pdf_ready'),
    pricing: get(group, key, 'pricing_view'),
    intent: get(group, key, 'paid_intent'),
  })).filter(row => row.visits).sort((a, b) => b.visits - a.visits)
  return table([firstHeading, '访问会话', '首次编辑 / 访问', '生成 PDF', '明确意向 / 看价格'], rows.map(row => [
    row.label, number(row.visits), fraction(row.edited, row.visits), number(row.pdfs), fraction(row.intent, row.pricing),
  ]), '本期暂无访问样本。')
}

function categoryCounts(get, group, metric, labels, heading, countHeading, noRows) {
  const rows = Object.entries(labels).map(([key, label]) => ({ label, count: get(group, key, metric) }))
    .filter(row => row.count).sort((a, b) => b.count - a.count)
  return table([heading, countHeading], rows.map(row => [row.label, number(row.count)]), noRows)
}

function trend(get, days) {
  const daysWithTotals = days.map(day => ({
    day, visits: get('day', day, 'visit'), edited: get('day', day, 'first_edit'),
  }))
  const maxVisits = Math.max(...daysWithTotals.map(row => row.visits))
  if (!maxVisits) return empty('本期暂无访问样本。')
  const cells = daysWithTotals.map(({ day, visits, edited }) => {
    const description = `${day} 进站 ${number(visits)}，首次编辑 ${number(edited)}`
    return `<li title="${description}" aria-label="${description}">
      <div class="trend-column" aria-hidden="true">
        <div class="trend-visit" style="--height:${visits / maxVisits * 100}%"></div>
        <div class="trend-edit" style="--height:${edited / maxVisits * 100}%"></div>
      </div>
    </li>`
  })
  return `<div class="trend-key"><span>进站</span><span>首次编辑</span></div>
    <ol class="trend" aria-label="最近 28 天进站及首次编辑">${cells.join('')}</ol>
    <div class="trend-dates"><span>${days[0]}</span><span>${days.at(-1)}</span></div>
    <details><summary>查看每日计数</summary>${table(['UTC 日期', '访问会话', '首次编辑 / 访问'], daysWithTotals.map(row =>
      [row.day, number(row.visits), fraction(row.edited, row.visits)]), '')}</details>`
}

export function renderDashboard({ cohort, period, eventRows, listRows }) {
  if (!['live', 'test'].includes(cohort)) throw new Error('报表分组无效。')
  const event = readReportRows('events', eventRows, period)
  const list = readReportRows('list', listRows, period)
  const total = step => event('summary', '', step)
  const visits = total('visit')
  const pricing = total('pricing_view')
  const accounts = list('account', '', 'registered')
  const waitlist = list('request', 'waitlist', 'all_time')
  const inquiries = list('request', 'private-inquiry', 'all_time')
  const confirmed = list('intent', '', 'confirmed')
  const allLeads = list('intent', '', 'all_leads')
  const responses = Object.keys(heardFrom).reduce((sum, source) => sum + list('heard_from', source, 'responses'), 0)
  const campaignLabels = Object.fromEntries(campaigns.map(campaign => [campaign, campaign]))
  const writingSteps = Object.entries(stages).map(([key, label], index, all) => ({
    key, label, count: total(key), denominator: index ? total(all[index - 1][0]) : visits,
  }))
  const paidSteps = [
    { key: 'pricing_view', label: '查看价格', count: pricing, denominator: visits },
    { key: 'plan_click', label: '从价格页点击方案', count: total('plan_click'), denominator: pricing },
    { key: 'paid_intent', label: '确认刚才点击的付费方案', count: total('paid_intent'), denominator: total('plan_click') },
  ]
  const planRows = Object.entries(plans).map(([plan, label]) => {
    const clicks = event('plan', plan, 'plan_click')
    const supported = ['solo', 'team'].includes(plan)
    return { label, clicks, intention: supported ? fraction(event('plan', plan, 'paid_intent'), clicks) : '无此确认入口' }
  })
  const gate = cohort === 'test'
    ? '当前展示测试分组，门 A 按生产分组判断。'
    : '门 A 的目标为 30–50 位经人工核实的有效候补，或一笔经人工核实的外部付款。'
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>PaperHarbor 站长报表</title>
<style>
${styles}
</style>
</head>
<body>
<main>
  <header class="masthead">
    <p class="brand">PaperHarbor</p>
    <h1>站长转化报表</h1>
    <p class="period">${cohort === 'live' ? '生产分组' : '测试分组'} · ${period.start} 至 ${period.end}（UTC，近 28 天）</p>
    <p class="muted">生成于 ${formatDateTime.format(period.generatedAt)} UTC。最后一天仍在进行时，计数仅覆盖生成前的数据。</p>
  </header>

  <section class="overview" aria-label="本期概览">
    ${stats([
      ['进站会话', number(visits)],
      ['首次编辑 / 进站', fraction(total('first_edit'), visits)],
      ['新增编辑器账号', number(accounts)],
      cohort==='live'?['Solo 首次付款账号', number(['pricing','export','unknown'].reduce((n,s)=>n+list('solo_sales',s,'paid'),0))]:
        ['明确付费意向 · 去重人数', number(confirmed)],
    ])}
  </section>

  ${referralFunnel(event, list, cohort === 'live')}

  ${soloFunnel(event, list, cohort === 'live')}

  <section aria-labelledby="writing-title">
    <h2 id="writing-title">从进站到下载修改后的 PDF</h2>
    <p>按同一会话中的事件顺序统计。每步数字依次为到达会话、上一步会话和转化率。底色按进站总量绘制。已登录用户无需再注册，推广链接也可以直接进入写作页。</p>
    ${visits ? bars(writingSteps, visits) : empty('本期暂无访问样本，写作转化率暂不可计算。')}
    ${stats([
      ['点击写作或预览入口 / 进站', fraction(total('start_writing'), visits)],
      ['遇到编译错误 / 编辑器可用', fraction(total('compile_error'), total('editor_ready'))],
      ['点击下载源文件 / 进站', fraction(total('source_download'), visits)],
    ])}
    <p class="muted">下载指标统计点击。进入会话的日期用于分组，每个步骤使用首次记录，后续步骤可跨日。</p>
    <p>本地导入 .tex / ZIP 的会话 · 选择文件 ${number(total('import_attempt'))} · 成功预览 PDF ${number(total('import_preview'))} · 导入或首次预览失败 ${number(total('import_error'))}</p>
    <details><summary>打开编辑器的方式</summary>
      ${categoryCounts(event, 'editor_mode', 'open_editor', modes, '打开方式', '会话数', '本期暂无符合写作漏斗顺序的打开记录。')}
    </details>
  </section>

  <section aria-labelledby="signup-title">
    <h2 id="signup-title">注册与登录</h2>
    ${stats([
      ['看到注册界面 / 进站', fraction(total('signup_view'), visits)],
      ['从注册界面完成注册 / 看过界面', fraction(total('signup_complete'), total('signup_view'))],
      ['完成注册且缺少此前界面记录', number(total('signup_without_view'))],
      ['完成登录 / 进站', fraction(total('login_complete'), visits)],
    ])}
    <p class="muted">名单库实际新增账号 ${number(accounts)} 个。会话分支使用浏览事件，账号按创建时间独立统计。</p>
  </section>

  <section aria-labelledby="intent-title">
    <h2 id="intent-title">价格到明确付费意向</h2>
    <p>访客须在同一会话中查看价格、点击某个方案，再明确确认该方案。这里单独统计候补意向。直接购买 Solo 无须填写意向表，请在上方查看实际转化。</p>
    ${visits ? bars(paidSteps, visits) : empty('本期暂无访问样本，商业转化率暂不可计算。')}
    ${pricing ? table(['方案', '价格页后点击会话', '确认意向 / 点击'], planRows.map(({ label, clicks, intention }) =>
      [label, number(clicks), intention]), '') : empty('本期暂无价格页会话。')}
    <h3>生成 PDF 后的商业行为</h3>
    ${stats([
      ['之后查看价格 / 生成 PDF', fraction(total('pricing_after_pdf'), total('pdf_ready'))],
      ['之后确认付费意向 / 生成 PDF', fraction(total('intent_after_pdf'), total('pdf_ready'))],
    ])}
    <h3>其他商业动作</h3>
    ${stats([
      ['提交候补 / 进站', fraction(total('waitlist_submit'), visits)],
      ['提交私有部署咨询 / 进站', fraction(total('private_inquiry'), visits)],
      ['点击付款链接 / 进站', fraction(total('payment_link_click'), visits)],
    ])}
    <p class="muted">本节按会话统计方案意向和付款链接点击。</p>
  </section>

  <section aria-labelledby="leads-title">
    <h2 id="leads-title">候补、私有部署和意向名单</h2>
    ${stats([
      ['候补 · 本期 / 累计', `${number(list('request', 'waitlist', 'in_window'))} / ${number(waitlist)}`],
      ['私有部署咨询 · 本期 / 累计', `${number(list('request', 'private-inquiry', 'in_window'))} / ${number(inquiries)}`],
      ['明确付费意向 · 本期去重人数', number(confirmed)],
    ])}
    <p>${gate} 当前累计候补 ${number(waitlist)} 条，名单有效性须人工核实。</p>
    ${categoryCounts(list, 'intent_plan', 'confirmed', { solo: plans.solo, team: plans.team }, '明确意向方案', '去重人数',
      '本期暂无明确付费意向名单。')}
    <p class="muted">名单库按邮箱去重，同一人选了两个付费方案可在这两行各计一次。候补和私有部署各按提交类型汇总。</p>
  </section>

  <section aria-labelledby="sources-title">
    <h2 id="sources-title">推广渠道</h2>
    <h3>进站渠道 · 自动记录</h3>
    ${breakdown(event, 'channel', channels, '渠道')}
    <p class="muted">渠道取进站时记录的值。首次编辑使用写作漏斗，明确意向使用上方的有序商业漏斗。</p>
    <h3>付费意向名单 · 自动记录</h3>
    ${categoryCounts(list, 'intent_channel', 'confirmed', channels, '渠道', '去重人数', '本期暂无明确付费意向名单。')}
    <p class="muted">每人按本期首次确认意向的渠道计一次。</p>
    <h3>用户主动回答的来源</h3>
    <p>回答人数 / 本期有候补、咨询或付费意向的去重人数为 ${fraction(responses, allLeads)}。</p>
    ${categoryCounts(list, 'heard_from', 'responses', heardFrom, '自报来源', '回答人数', '本期暂无自报来源。')}
    <p class="muted">每人取本期首次非空回答。</p>
    <details><summary>推广活动</summary>
      ${breakdown(event, 'campaign', campaignLabels, '活动代码')}
      ${categoryCounts(list, 'intent_campaign', 'confirmed', { '': '无活动标记', ...campaignLabels }, '意向名单活动代码', '去重人数',
        '本期暂无明确付费意向名单。')}
    </details>
  </section>

  <section aria-labelledby="devices-title">
    <h2 id="devices-title">设备与进站页面</h2>
    ${breakdown(event, 'device', devices, '设备')}
    ${breakdown(event, 'entry', entries, '进站页面')}
  </section>

  <section aria-labelledby="trend-title">
    <h2 id="trend-title">每日趋势</h2>
    ${trend(event, period.days)}
  </section>

  <section aria-labelledby="feedback-title">
    <h2 id="feedback-title">使用反馈</h2>
    ${categoryCounts(event, 'feedback', 'feedback', feedback, '反馈类别', '会话数', '本期暂无使用反馈。')}
  </section>
</main>
</body>
</html>\n`
}

const styles = `
  :root{color-scheme:light;--ink:#17252d;--muted:#50646c;--paper:#f4f6f3;--card:#fff;--rule:#d9e2dc;--accent:#146d59;--light:#c8ded4}
  *,*::before,*::after{box-sizing:border-box}
  body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.6 system-ui,sans-serif}
  main{width:min(72rem,100%);margin:auto;padding:clamp(1rem,4vw,3rem)}
  .masthead{padding:clamp(1.25rem,4vw,2.75rem);margin-bottom:1.25rem;border-radius:1rem;background:#173c37;color:#fff}
  .brand{font-weight:650;letter-spacing:.07em;color:#bce1d3}
  h1,h2,h3,p{margin-top:0}
  h1{font-size:clamp(2rem,6vw,3.8rem);line-height:1.14;margin-bottom:.65rem}
  h2{font-size:clamp(1.3rem,3vw,1.65rem);line-height:1.25;margin-bottom:.7rem}
  h3{font-size:1.05rem;margin:1.35rem 0 .5rem}
  p{margin-bottom:.8rem}
  p:last-child{margin-bottom:0}
  .period{font-weight:650}
  .muted{color:var(--muted);font-size:.9rem}
  .masthead .muted{color:#d3e7df}
  section{padding:clamp(1rem,3vw,1.65rem);margin-bottom:1rem;border:1px solid var(--rule);border-radius:.85rem;background:var(--card)}
  section.overview{padding:0;border:0;background:transparent}
  .stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(11rem,100%),1fr));gap:.65rem;margin:.8rem 0}
  .stats>div{min-width:0;padding:.75rem .85rem;border-radius:.6rem;background:#edf3ee}
  .overview .stats>div{background:var(--card);border:1px solid var(--rule)}
  .stats dt{font-size:.85rem;color:var(--muted)}
  .stats dd{font-weight:690;font-size:1.05rem;font-variant-numeric:tabular-nums;margin:.15rem 0 0;overflow-wrap:anywhere}
  .overview .stats dd{font-size:clamp(1.12rem,3vw,1.8rem)}
  .bars{list-style:none;margin:1rem 0 1.25rem;padding:0;display:grid;gap:.65rem}
  .bar-label{display:flex;flex-wrap:wrap;gap:.2rem .8rem;justify-content:space-between;align-items:baseline;font-size:.93rem}
  .bar-label span,table,.trend-dates{font-variant-numeric:tabular-nums}
  .bar-track{height:.55rem;margin-top:.25rem;border-radius:2rem;background:#edf3ee;overflow:hidden}
  .bar-fill{height:100%;width:var(--width);border-radius:2rem;background:var(--accent)}
  .empty{padding:.75rem .9rem;border:1px dashed #a9bab1;border-radius:.6rem;color:var(--muted);background:#f9fbf9}
  details{margin-top:1rem}
  summary{width:fit-content;padding:.15rem 0;color:var(--accent);font-weight:620;cursor:pointer}
  .table-wrap{overflow-x:auto;margin:.55rem 0 1rem}
  table{width:100%;border-collapse:collapse;font-size:.92rem}
  th,td{padding:.48rem .55rem;border-bottom:1px solid var(--rule);text-align:left;vertical-align:top}
  thead th{color:var(--muted);font-weight:570}
  tbody th{font-weight:620;overflow-wrap:anywhere}
  td{white-space:nowrap}
  .trend-key{display:flex;gap:1rem;font-size:.9rem}
  .trend-key span::before{content:'';width:.65rem;height:.65rem;display:inline-block;background:var(--light);margin-right:.4rem;border-radius:.15rem}
  .trend-key span+span::before{background:var(--accent)}
  .trend{height:7.5rem;margin:.45rem 0 0;padding:0;display:grid;grid-template-columns:repeat(28,minmax(0,1fr));gap:.18rem;list-style:none;border-bottom:1px solid var(--rule)}
  .trend-column{position:relative;height:100%}
  .trend-visit,.trend-edit{position:absolute;inset:auto 0 0;height:var(--height);border-radius:.2rem .2rem 0 0}
  .trend-visit{background:var(--light)}
  .trend-edit{background:var(--accent)}
  .trend-dates{display:flex;justify-content:space-between;color:var(--muted);font-size:.83rem}
  @media(max-width:40rem){
    .table-wrap{overflow:visible}
    table,tbody,tr,tbody th,td{display:block}
    thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
    tbody tr{padding:.45rem 0;border-bottom:1px solid var(--rule)}
    tbody th,td{padding:.15rem .2rem;border:0}
    td{display:flex;gap:.4rem;justify-content:space-between;white-space:normal}
    td::before{content:attr(data-label);color:var(--muted)}
    .overview .stats{grid-template-columns:repeat(2,minmax(0,1fr))}
  }
`
