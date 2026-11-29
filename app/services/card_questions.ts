import type { Drill, DrillMessage } from '#services/drill_builder'
import { seededRandom, shuffle } from '#services/random'
import type { QuestionCard, SlotsCard } from '#types/content'
import type { Outcome } from '#types/play'

export interface CardOption {
  id: string
  /** Lesson Markdown (one line), or LaTeX in $…$ for a drill. */
  text: string
  textEs: string | null
  why: string | null
  whyEs: string | null
  role: 'correct' | 'wrong'
}

/**
 * A lesson's question or drill card as asked: options shuffled, roles kept
 * on the server until the player answers.
 */
export interface CardQuestion {
  kind: 'question' | 'drill'
  /** Lesson Markdown; null for a drill, whose prompt is `promptMessage`. */
  prompt: string | null
  promptEs: string | null
  promptMessage: DrillMessage | null
  options: CardOption[]
  expected: CardOption
  explanation: string
  explanationEs: string | null
}

/**
 * Every right answer is stored as "a", so the options are shuffled the way
 * rounds shuffle authored layers (D-115), seeded by "<lessonId>:card:<item>":
 * a reload shows the same order, a question that comes back a new one.
 */
export function questionFromCard(card: QuestionCard, seed: string): CardQuestion {
  const options = card.options.map((option) => ({
    id: option.id,
    text: option.text,
    textEs: card.es?.options?.[option.id] ?? null,
    why: option.why ?? null,
    whyEs: card.es?.why?.[option.id] ?? null,
    role: card.accepted.includes(option.id) ? ('correct' as const) : ('wrong' as const),
  }))
  const shuffled = shuffle(options, seededRandom(seed))
  return {
    kind: 'question',
    prompt: card.prompt,
    promptEs: card.es?.prompt ?? null,
    promptMessage: null,
    options: shuffled,
    expected: shuffled.find((o) => o.role === 'correct')!,
    explanation: card.explanation,
    explanationEs: card.es?.explanation ?? null,
  }
}

/**
 * A drill card: the algorithm drill of rounds, already shuffled by its seed.
 */
export function questionFromDrill(drill: Drill): CardQuestion {
  const options = drill.options.map((option) => ({
    id: option.id,
    text: option.text,
    textEs: null,
    why: null,
    whyEs: null,
    role: option.role,
  }))
  const explanation = 'text' in drill.explanation ? drill.explanation : { text: '', textEs: null }
  return {
    kind: 'drill',
    prompt: null,
    promptEs: null,
    promptMessage: drill.prompt,
    options,
    expected: options.find((o) => o.role === 'correct')!,
    explanation: explanation.text,
    explanationEs: explanation.textEs,
  }
}

export interface SlotsSlot {
  id: string
  label: string
  labelEs: string | null
}

export interface SlotsChip {
  id: string
  /** Lesson Markdown, one line. */
  text: string
  textEs: string | null
  /** The slot it belongs in; null for a fakeout. Kept on the server. */
  slot: string | null
  why: string
  whyEs: string | null
}

/**
 * A slots card as asked (D-128): the slots in the author's order, the chips
 * shuffled like a question's options.
 */
export interface SlotsCheck {
  prompt: string
  promptEs: string | null
  slots: SlotsSlot[]
  chips: SlotsChip[]
  explanation: string
  explanationEs: string | null
}

export interface SlotsFeedback {
  outcome: Outcome
  /** Every slot, with the chip the player put there and the one that goes there. */
  slots: { slot: SlotsSlot; placed: SlotsChip | null; right: SlotsChip; correct: boolean }[]
  /** Chips put in a slot that isn't theirs, each with its why. */
  misplaced: { chip: SlotsChip; slot: SlotsSlot }[]
  /** The fakeouts: chips that go in no slot. */
  leftOut: SlotsChip[]
}

/** Same seed rule as `questionFromCard`: a card that comes back is reshuffled. */
export function slotsFromCard(card: SlotsCard, seed: string): SlotsCheck {
  const chips = card.chips.map((chip) => ({
    id: chip.id,
    text: chip.text,
    textEs: card.es?.chips?.[chip.id] ?? null,
    slot: chip.slot,
    why: chip.why,
    whyEs: card.es?.why?.[chip.id] ?? null,
  }))
  return {
    prompt: card.prompt,
    promptEs: card.es?.prompt ?? null,
    slots: card.slots.map((slot) => ({
      id: slot.id,
      label: slot.label,
      labelEs: card.es?.slots?.[slot.id] ?? null,
    })),
    chips: shuffle(chips, seededRandom(seed)),
    explanation: card.explanation,
    explanationEs: card.es?.explanation ?? null,
  }
}

/**
 * The player's arrangement, slot id → chip id. Null unless every slot holds
 * a real chip: an incomplete form isn't graded. A chip in two slots (possible
 * with the no-JS selects) is graded, and is wrong in at least one of them.
 */
export function gradeSlots(
  check: SlotsCheck,
  placement: Record<string, unknown> | null
): { outcome: 'correct' | 'wrong'; chosen: string } | null {
  if (!placement) return null
  const chipIds = new Set(check.chips.map((c) => c.id))
  const placed: [string, string][] = []
  for (const slot of check.slots) {
    const chip = placement[slot.id]
    if (typeof chip !== 'string' || !chipIds.has(chip)) return null
    placed.push([slot.id, chip])
  }
  const slotOf = new Map(check.chips.map((c) => [c.id, c.slot]))
  const right = placed.every(([slot, chip]) => slotOf.get(chip) === slot)
  return {
    outcome: right ? 'correct' : 'wrong',
    chosen: placed.map(([slot, chip]) => `${slot}=${chip}`).join(','),
  }
}

/** `chosen` as stored by `gradeSlots` ("state=b,transition=a"); null for a give-up. */
export function parsePlacement(chosen: string | null): Map<string, string> {
  if (!chosen) return new Map()
  return new Map(
    chosen.split(',').flatMap((pair) => {
      const [slot, chip] = pair.split('=')
      return slot && chip ? [[slot, chip] as [string, string]] : []
    })
  )
}

export function slotsFeedback(
  check: SlotsCheck,
  outcome: Outcome,
  chosen: string | null
): SlotsFeedback {
  const placement = parsePlacement(chosen)
  const chipById = new Map(check.chips.map((c) => [c.id, c]))
  const slots = check.slots.map((slot) => {
    const placed = chipById.get(placement.get(slot.id) ?? '') ?? null
    return {
      slot,
      placed,
      right: check.chips.find((c) => c.slot === slot.id)!,
      correct: placed?.slot === slot.id,
    }
  })
  return {
    outcome,
    slots,
    // A chip placed twice (no-JS selects) shows its why once.
    misplaced: slots
      .flatMap(({ slot, placed, correct }) => (placed && !correct ? [{ chip: placed, slot }] : []))
      .filter((entry, i, all) => all.findIndex((e) => e.chip.id === entry.chip.id) === i),
    leftOut: check.chips.filter((c) => c.slot === null),
  }
}
