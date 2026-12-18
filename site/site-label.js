import {suffixes} from './site-suffixes.js'

// Only a site name. Never accept a full URL, IP, path, email, credentials, or free text.
const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/
const excluded = /(?:^|\.)(?:paperharbor\.org|pages\.dev|localhost|local|internal|intranet|invalid|example|test|private|onion|lan|home|arpa|tex|pdf|zip|doc|html|json|png|svg|css|js|txt|mdx|exe|jpg|jpeg|mov)$/
export function siteSyntax(site) {
  if (typeof site !== 'string' || site.length > 120 || !hostPattern.test(site) || excluded.test(site)) return false
  const labels = site.split('.')
  if (labels[0].length > 40 || /^[0-9a-f]{16,}$/.test(labels[0])) return false
  return !suffixes.has(site) && suffixes.has(labels.slice(1).join('.'))
}

// Collapse common service aliases. Avoid keeping potentially personal subdomains.
const names = new Map(Object.entries({
  github:'github.com', reddit:'reddit.com', producthunt:'producthunt.com', ph:'producthunt.com',
  hackernews:'ycombinator.com', hn:'ycombinator.com', x:'x.com', twitter:'x.com',
  youtube:'youtube.com', linkedin:'linkedin.com', zhihu:'zhihu.com', google:'google.com',
  bing:'bing.com', chatgpt:'chatgpt.com', perplexity:'perplexity.ai', claude:'claude.ai',
  xiaohongshu:'xiaohongshu.com', bilibili:'bilibili.com',
  't.co':'x.com', 'twitter.com':'x.com','redd.it':'reddit.com','lnkd.in':'linkedin.com',
  'youtu.be':'youtube.com','xhslink.com':'xiaohongshu.com'
}))
function siteName(host) {
  if (typeof host !== 'string' || host.length > 253 || !hostPattern.test(host)) return
  const labels = host.split('.')
  const compound = suffixes.has(labels.slice(-2).join('.'))
  const site = labels.slice(compound ? -3 : -2).join('.')
  if (siteSyntax(site)) return names.get(site) || site
}
export function landingSite(params, referrer, origin) {
  const tag = (params.get('utm_source') || '').trim().toLowerCase()
  const explicit = names.get(tag) || siteName(tag)
  if (explicit) return explicit
  if (referrer) {
    try {
      const url = new URL(referrer)
      if (url.origin !== origin && !/(^|\.)paperharbor\.org$/.test(url.hostname)) {
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return 'other'
        return siteName(url.hostname) || 'other'
      }
    } catch { return 'other' }
  }
  return tag ? 'other' : 'direct'
}
