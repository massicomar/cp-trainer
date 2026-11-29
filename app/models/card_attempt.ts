import { CardAttemptSchema } from '#database/schema'
import type { Outcome } from '#types/play'

/**
 * An answer to a lesson's question or drill card. `item_index` is the lesson
 * item it was asked at, so a question that comes back at the end of the
 * lesson gets its own row. `chosen` is the option id as shown (drill options
 * are lettered after shuffling), or for a slots card the arrangement as
 * "slot=chip,…" in slot order; null for gave_up.
 */
export default class CardAttempt extends CardAttemptSchema {
  declare outcome: Outcome
}
