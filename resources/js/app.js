import htmx from 'htmx.org'

window.htmx = htmx

/**
 * Header menus (theme, language): one open at a time; a click outside or
 * Escape closes them. Without JavaScript they still open and close.
 */
document.addEventListener('click', (event) => {
  for (const picker of document.querySelectorAll('details.picker[open]')) {
    if (!picker.contains(event.target)) picker.open = false
  }
})

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  for (const picker of document.querySelectorAll('details.picker[open]')) {
    picker.open = false
    picker.querySelector('summary').focus()
  }
})

/**
 * Setup presets ("All subjects", "Only DP", "Same as last time"): tick the
 * matching chips, then fire `change` so HTMX refreshes the match count. In
 * the Custom panel, "Same as last time" also restores the subtopics and the
 * kinds of short questions ("*" ticks them all).
 */
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-preset-subjects]')
  if (!button) return

  const form = button.closest('form')
  const tick = (name, values) => {
    if (values === undefined) return
    const wanted = values.split(',')
    for (const box of form.querySelectorAll(`input[name="${name}"]`)) {
      box.checked = values === '*' || wanted.includes(box.value)
    }
  }
  tick('subjects[]', button.dataset.presetSubjects)
  tick('tiers[]', button.dataset.presetTiers)
  tick('problems', button.dataset.presetProblems)
  tick('drills', button.dataset.presetDrills)
  tick('techniques[]', button.dataset.presetTechniques)
  tick('drillKinds[]', button.dataset.presetKinds)
  form.dispatchEvent(new Event('change', { bubbles: true }))
})

/**
 * Contribute page: repeatable rows. A `[data-add-row="x"]` button clones
 * `template[data-row-template="x"]` into `[data-rows="x"]`, both looked up in
 * the nearest `[data-rows-scope]` (the form, or one layer for its options).
 * The template's placeholder (`__i__`, `__j__`) becomes the next free index.
 * `data-preset` (JSON) pre-fills the new row's key / kind / prompt.
 */
document.addEventListener('click', (event) => {
  const add = event.target.closest('[data-add-row]')
  const remove = event.target.closest('[data-remove-row]')
  if (!add && !remove) return

  const form = (add ?? remove).closest('form')
  if (add) {
    const name = add.dataset.addRow
    const scope = add.closest('[data-rows-scope]')
    const list = scope.querySelector(`[data-rows="${name}"]`)
    const template = scope.querySelector(`template[data-row-template="${name}"]`)
    const index = Number(list.dataset.next || 0)
    list.dataset.next = String(index + 1)
    list.insertAdjacentHTML(
      'beforeend',
      template.innerHTML.replaceAll(template.dataset.placeholder, String(index))
    )
    const row = list.lastElementChild
    if (add.dataset.preset) {
      const preset = JSON.parse(add.dataset.preset)
      for (const [field, value] of Object.entries(preset)) {
        const input = row.querySelector(`[name$="[${field}]"]`)
        if (input) input.value = value
      }
    }
    row.querySelector('input, select, textarea')?.focus()
  } else {
    remove.closest('[data-row]').remove()
  }
  form.dispatchEvent(new Event('change', { bubbles: true }))
})

/**
 * "Copy" on the contribute page's preview.
 */
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-copy]')
  if (!button) return
  const source = document.querySelector(button.dataset.copy)
  await navigator.clipboard.writeText(source.textContent)
  const label = button.textContent
  button.textContent = button.dataset.copied ?? 'Copied'
  setTimeout(() => (button.textContent = label), 1500)
})

/**
 * Lesson diagrams (partials/diagram.edge): every step is already in the page.
 * Back / Next / Restart are links to ?step=n for when JavaScript is off; here
 * they show the step in place. Play steps forward on its own, and each step's
 * sentence goes to the live region for screen readers. Works after HTMX swaps.
 */
const DIAGRAM_PLAY_MS = 900
let diagramTimer = null

function stopDiagram() {
  clearInterval(diagramTimer)
  diagramTimer = null
  for (const button of document.querySelectorAll('[data-diagram-play]')) {
    button.textContent = button.dataset.play
  }
}

function showDiagramStep(diagram, wanted, announce = true) {
  const steps = diagram.querySelectorAll('[data-diagram-step]')
  const at = Math.max(0, Math.min(steps.length - 1, wanted))
  steps.forEach((step, i) => (step.hidden = i !== at))
  diagram.dataset.step = String(at)

  const setLink = (go, enabled, target) => {
    const link = diagram.querySelector(`[data-diagram-go="${go}"]`)
    link.classList.toggle('is-disabled', !enabled)
    if (enabled) link.removeAttribute('aria-disabled')
    else link.setAttribute('aria-disabled', 'true')
    link.href = link.href.replace(/step=\d+/, `step=${target}`)
  }
  setLink('back', at > 0, Math.max(0, at - 1))
  setLink('next', at < steps.length - 1, Math.min(steps.length - 1, at + 1))

  const count = diagram.querySelector('[data-diagram-count]')
  count.textContent = count.dataset.template.replace('#', String(at + 1))
  if (announce) {
    diagram.querySelector('[data-diagram-live]').textContent = steps[at]
      .querySelector('.diagram__text')
      .textContent.trim()
  }
  return at === steps.length - 1
}

document.addEventListener('click', (event) => {
  const go = event.target.closest('[data-diagram-go]')
  const play = event.target.closest('[data-diagram-play]')
  if (!go && !play) return
  const diagram = (go ?? play).closest('[data-diagram]')
  event.preventDefault()
  const at = Number(diagram.dataset.step)

  if (play) {
    if (diagramTimer) return stopDiagram()
    if (at === diagram.querySelectorAll('[data-diagram-step]').length - 1)
      showDiagramStep(diagram, 0)
    play.textContent = play.dataset.pause
    diagramTimer = setInterval(() => {
      const last = showDiagramStep(diagram, Number(diagram.dataset.step) + 1)
      if (last) stopDiagram()
    }, DIAGRAM_PLAY_MS)
    return
  }

  stopDiagram()
  if (go.getAttribute('aria-disabled') === 'true') return
  const target = { back: at - 1, next: at + 1, restart: 0 }[go.dataset.diagramGo]
  showDiagramStep(diagram, target)
})

function setUpDiagrams() {
  stopDiagram()
  for (const play of document.querySelectorAll('[data-diagram-play]')) play.hidden = false
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setUpDiagrams)
else setUpDiagrams()
document.addEventListener('htmx:afterSettle', setUpDiagrams)

/**
 * Slots cards (partials/slots.edge, D-128). Without JavaScript each box is a
 * <select>; here the selects hide and stay the form's values. Tap a chip
 * (it's pressed), then a box: the chip goes in, and a chip already there
 * goes back to the pieces. Tapping a box with no chip pressed sends its chip
 * back. "Check" waits until every box holds a chip. Works after HTMX swaps.
 */
function slotsSelected(form) {
  return form.querySelector('[data-chip][aria-pressed="true"]')
}

function announceSlots(form, template, chip, box) {
  form.querySelector('[data-slots-live]').textContent = template
    .replace('{chip}', chip.textContent.trim())
    .replace('{slot}', box ? box.dataset.label : '')
}

function renderSlots(form) {
  let full = true
  for (const box of form.querySelectorAll('[data-slot-box]')) {
    const select = form.querySelector(`[data-slot-select="${box.dataset.slotBox}"]`)
    const chip = select.value && form.querySelector(`[data-chip="${select.value}"]`)
    const empty = box.querySelector('.slot__empty')
    box.classList.toggle('is-filled', Boolean(chip))
    empty.hidden = Boolean(chip)
    box.setAttribute(
      'aria-label',
      `${box.dataset.label}: ${chip ? chip.textContent.trim() : empty.textContent.trim()}`
    )
    box.querySelector('.slot__chip')?.remove()
    if (chip) {
      const copy = document.createElement('span')
      copy.className = 'chip slot__chip'
      copy.innerHTML = chip.innerHTML
      if (chip.lang) copy.lang = chip.lang
      box.append(copy)
    } else {
      full = false
    }
  }
  const placed = new Set([...form.querySelectorAll('[data-slot-select]')].map((s) => s.value))
  // A placed chip leaves the pool (on a phone its gap would be a whole row).
  for (const chip of form.querySelectorAll('[data-chip]')) {
    chip.closest('li').hidden = placed.has(chip.dataset.chip)
  }
  form.classList.toggle('is-choosing', Boolean(slotsSelected(form)))
  form.querySelector('[data-slots-check]').disabled = !full
}

document.addEventListener('click', (event) => {
  const form = event.target.closest('[data-slots].is-live')
  if (!form) return
  const chip = event.target.closest('[data-chip]')
  const box = event.target.closest('[data-slot-box]')

  if (chip) {
    const pressed = chip.getAttribute('aria-pressed') === 'true'
    for (const other of form.querySelectorAll('[data-chip]'))
      other.setAttribute('aria-pressed', 'false')
    chip.setAttribute('aria-pressed', String(!pressed))
    renderSlots(form)
    return
  }
  if (!box) return
  const select = form.querySelector(`[data-slot-select="${box.dataset.slotBox}"]`)
  const selected = slotsSelected(form)
  if (selected) {
    // A chip is in one box at a time.
    for (const other of form.querySelectorAll('[data-slot-select]')) {
      if (other.value === selected.dataset.chip) other.value = ''
    }
    select.value = selected.dataset.chip
    selected.setAttribute('aria-pressed', 'false')
    announceSlots(form, form.dataset.placed, selected, box)
    renderSlots(form)
  } else if (select.value) {
    const back = form.querySelector(`[data-chip="${select.value}"]`)
    select.value = ''
    announceSlots(form, form.dataset.returned, back, null)
    // Visible again only after the render: then focus can follow it.
    renderSlots(form)
    back.focus()
  }
})

function setUpSlots() {
  for (const form of document.querySelectorAll('[data-slots]:not(.is-live)')) {
    form.classList.add('is-live')
    for (const select of form.querySelectorAll('[data-slot-select]')) select.hidden = true
    for (const box of form.querySelectorAll('[data-slot-box]')) box.hidden = false
    form.querySelector('[data-slots-hint]').hidden = false
    form.querySelector('[data-slots-hint-nojs]').hidden = true
    renderSlots(form)
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setUpSlots)
else setUpSlots()
document.addEventListener('htmx:afterSettle', setUpSlots)
