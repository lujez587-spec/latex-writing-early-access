import { member } from '../member.js'
import { access } from '../access.js'
import { handleVault } from '../vault-store.js'

export function onRequest(context) {
  return handleVault(context, { member, access })
}
