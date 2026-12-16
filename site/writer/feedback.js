export function setupFeedback(record, qa, enabled = true) {
  const accountFeedback = document.getElementById('accountFeedback')
  if (qa) for (const link of document.querySelectorAll('[data-writer-plans]')) {
    link.href = '/?from=writer&qa=1#pricing'
  }
  if (!enabled) {
    accountFeedback.hidden = true
    return { afterDownload() {}, reset() {} }
  }

  const panel = document.getElementById('downloadFeedback')
  const question = document.getElementById('feedbackQuestion')
  const toggle = document.getElementById('feedbackOpen')
  const thanks = document.getElementById('feedbackThanks')
  const status = document.getElementById('feedbackStatus')
  const dismiss = document.getElementById('feedbackDismiss')
  const account = document.getElementById('user')
  const download = document.getElementById('downloadPDF')
  const choices = panel.querySelectorAll('[data-feedback]')
  const key = 'ph-writer-feedback-' + (qa ? 'qa' : 'live')
  let state, trigger, pending = false

  try { state = sessionStorage.getItem(key) } catch { /* Keep state in memory when browser storage is unavailable. */ }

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
    toggle.hidden = submitted
    thanks.hidden = !submitted
    panel.hidden = false
    showQuestion(withQuestion && !submitted)
    if (withQuestion) (submitted ? thanks : choices[0]).focus()
  }

  function reset() {
    panel.hidden = true
    showQuestion(false)
    trigger = undefined
  }

  function closePanel() {
    const active = document.activeElement
    const restoreFocus = active === document.body || panel.contains(active)
    const returnTo = trigger?.getClientRects().length && !trigger.disabled ? trigger : account
    if (!state) remember('shown')
    reset()
    if (restoreFocus) returnTo.focus({ preventScroll: true })
  }

  accountFeedback.addEventListener('click', () => {
    if (account.getAttribute('aria-expanded') === 'true') account.click()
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
  for (const choice of choices) choice.addEventListener('click', async () => {
    if (pending || state === 'submitted') return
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

  return {
    afterDownload() {
      if (state) return
      remember('shown')
      if (panel.hidden) showPanel(download)
    },
    reset,
  }
}
