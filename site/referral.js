// Server and private report only. Never ship the public suffix database to the editor.
import {parse} from 'tldts'
import {siteSyntax} from './site-label.js'

export function isSiteLabel(site) {
  if (site === 'direct' || site === 'other' || site === 'unknown') return true
  if (!siteSyntax(site)) return false
  const parts = parse(site, {allowPrivateDomains:false})
  return parts.isIcann === true && parts.domain === site
}
