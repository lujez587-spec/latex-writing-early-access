const upgradeKey = 'ph-writer-solo-first-export'

function claimFirstExport() {
  if (localStorage.getItem(upgradeKey)) return false
  localStorage.setItem(upgradeKey, '1')
  return true
}

export function setupFeedback(record, qa, enabled = true, offer) {
  const upgrade = qa ? undefined : offer
  const accountFeedback = document.getElementById('accountFeedback')
  if (qa) for (const link of document.querySelectorAll('[data-writer-plans]')) {
    link.href = '/?from=writer&qa=1#pricing'
  }
  if (!enabled) accountFeedback.hidden = true
  if (!enabled && !upgrade) {
    return { afterDownload() {}, reset() {} }
  }

  const panel = document.getElementById('downloadFeedback')
  const question = document.getElementById('feedbackQuestion')
  const toggle = document.getElementById('feedbackOpen')
  const thanks = document.getElementById('feedbackThanks')
  const status = document.getElementById('feedbackStatus')
  const dismiss = document.getElementById('feedbackDismiss')
  const plans = panel.querySelector('.feedbackPlans')
  const upgradePanel = document.getElementById('feedbackUpgrade')
  const getSolo = document.getElementById('feedbackGetSolo')
  upgrade?.observe?.(getSolo)
  const upgradeStatus = document.getElementById('feedbackUpgradeStatus')
  const account = document.getElementById('user')
  const download = document.getElementById('downloadPDF')
  const choices = panel.querySelectorAll('[data-feedback]')
  const key = 'ph-writer-feedback-' + (qa ? 'qa' : 'live')
  let state, trigger, pending = false
  let revision = 0, attempted = false, checkoutPending = false

  if (enabled) {
    try { state = sessionStorage.getItem(key) } catch { /* Keep state in memory when browser storage is unavailable. */ }
  }

  function remember(value) {
    state = value
    try { sessionStorage.setItem(key, value) } catch { /* The prompt still works without storage. */ }
  }

  function showQuestion(open) {
    question.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
  }

  function showStatus(message, failed = false) {
    status.textContent = message
    status.classList.toggle('failed', failed)
    for (const choice of choices) {
      choice.setAttribute('aria-disabled', String(pending || state === 'submitted'))
    }
  }

  function showPanel(from, withQuestion = false) {
    trigger = from
    const submitted = state === 'submitted'
    toggle.hidden = !enabled || submitted
    thanks.hidden = !enabled || !submitted
    panel.hidden = false
    showQuestion(withQuestion && !submitted)
    if (withQuestion) (submitted ? thanks : choices[0]).focus()
  }

  function reset() {
    revision++
    panel.hidden = true
    showQuestion(false)
    upgradePanel.hidden = true
    plans.hidden = false
    checkoutPending = false
    getSolo.hidden = false
    getSolo.removeAttribute('aria-busy')
    getSolo.removeAttribute('aria-disabled')
    upgradeStatus.textContent = ''
    trigger = undefined
  }

  function closePanel() {
    const active = document.activeElement
    const restoreFocus = active === document.body || panel.contains(active)
    const returnTo = trigger?.getClientRects().length && !trigger.disabled ? trigger : account
    if (enabled && !state) remember('shown')
    reset()
    if (restoreFocus) returnTo.focus({ preventScroll: true })
  }

  accountFeedback.addEventListener('click', () => {
    if (!enabled) return
    if (account.getAttribute('aria-expanded') === 'true') account.click()
    reset()
    showPanel(account, true)
  })
  toggle.addEventListener('click', () => {
    if (state === 'submitted') {
      showPanel(trigger, true)
      return
    }
    const open = question.hidden
    showQuestion(open)
    if (open) choices[0].focus()
  })
  dismiss.addEventListener('click', closePanel)
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') closePanel()
  })
  getSolo.addEventListener('click', async event => {
    if (!event.isTrusted || !upgrade || panel.hidden || upgradePanel.hidden || getSolo.hidden || checkoutPending) return
    const ticket = revision
    checkoutPending = true
    getSolo.setAttribute('aria-busy', 'true')
    getSolo.setAttribute('aria-disabled', 'true')
    try {
      // Open checkout directly from the click so the browser retains user activation.
      const opened = await upgrade.checkout()
      if (ticket !== revision) return
      if (opened !== true) throw Error('Checkout unavailable')
      reset()
    } catch {
      if (ticket !== revision) return
      checkoutPending = false
      getSolo.removeAttribute('aria-busy')
      getSolo.removeAttribute('aria-disabled')
      getSolo.hidden = true
      upgradeStatus.textContent = 'Couldn’t open checkout. Try again from Backups.'
    }
  })
  for (const choice of choices) choice.addEventListener('click', async () => {
    if (!enabled || pending || state === 'submitted') return
    pending = true
    choice.setAttribute('aria-busy','true')
    showStatus('Sending feedback…')
    let received
    try { received = await record('feedback', { value: choice.dataset.feedback }) } catch { received = false }
    pending = false
    choice.removeAttribute('aria-busy')
    if (received !== true && received !== undefined) {
      showStatus('Couldn’t send feedback. Try again.', true)
      return
    }
    remember('submitted')
    showStatus(thanks.textContent)
    if (!panel.hidden) {
      const focused = question.contains(document.activeElement) || document.activeElement === toggle
      showPanel(trigger)
      if (focused) thanks.focus({ preventScroll: true })
    }
  })

  async function afterFirstExport() {
    if (attempted) return
    attempted = true
    const ticket = revision
    try {
      const locks = globalThis.navigator?.locks
      const claimed = locks ? await locks.request(upgradeKey, claimFirstExport) : claimFirstExport()
      if (!claimed || ticket !== revision || !panel.hidden) return
      if (await upgrade.eligible() !== true || ticket !== revision || !panel.hidden || document.hidden) return
      plans.hidden = true
      upgradePanel.hidden = false
      showPanel(download)
    } catch { /* Skip the offer when storage or eligibility cannot be confirmed. */ }
  }

  return {
    afterDownload() {
      if (upgrade) return afterFirstExport()
      if (state) return
      remember('shown')
      if (panel.hidden) showPanel(download)
    },
    reset,
  }
}
