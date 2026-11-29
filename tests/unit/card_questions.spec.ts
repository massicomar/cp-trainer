import { test } from '@japa/runner'
import { gradeSlots, parsePlacement, slotsFeedback, slotsFromCard } from '#services/card_questions'
import type { SlotsCard } from '#types/content'

const CARD: SlotsCard = {
  type: 'slots',
  key: 'parts',
  prompt: 'Sort them.',
  slots: [
    { id: 'state', label: 'State' },
    { id: 'transition', label: 'Transition' },
  ],
  chips: [
    { id: 'a', text: 'dp[i]', slot: 'state', why: 'What a cell means.' },
    { id: 'b', text: 'dp[i − 1] + dp[i − 2]', slot: 'transition', why: 'How a cell is built.' },
    { id: 'c', text: 'dp[n]', slot: null, why: 'Where the answer is read.' },
  ],
  explanation: 'State, then transition.',
  es: { slots: { state: 'Estado' }, chips: { c: 'dp[n] (es)' }, why: { a: 'Qué significa.' } },
}

test.group('Slots cards (D-128)', () => {
  test('slots in order, chips shuffled by the seed, Spanish per field', ({ assert }) => {
    const check = slotsFromCard(CARD, 'seed-1')

    assert.deepEqual(
      check.slots.map((s) => [s.id, s.labelEs]),
      [
        ['state', 'Estado'],
        ['transition', null],
      ]
    )
    assert.sameMembers(
      check.chips.map((c) => c.id),
      ['a', 'b', 'c']
    )
    assert.deepEqual(slotsFromCard(CARD, 'seed-1').chips, check.chips)
    const c = check.chips.find((chip) => chip.id === 'c')!
    assert.equal(c.textEs, 'dp[n] (es)')
    assert.isNull(c.whyEs)
    // Some seed orders them differently: a card that comes back is reshuffled.
    const orders = new Set(
      Array.from({ length: 12 }, (_, i) =>
        slotsFromCard(CARD, `seed-${i}`)
          .chips.map((chip) => chip.id)
          .join('')
      )
    )
    assert.isAbove(orders.size, 1)
  })

  test('graded only when every slot holds a real chip', ({ assert }) => {
    const check = slotsFromCard(CARD, 's')

    assert.isNull(gradeSlots(check, null))
    assert.isNull(gradeSlots(check, { state: 'a' }))
    assert.isNull(gradeSlots(check, { state: 'a', transition: 'z' }))
    assert.isNull(gradeSlots(check, { state: 'a', transition: ['b'] }))
    assert.deepEqual(gradeSlots(check, { state: 'a', transition: 'b', extra: 'c' }), {
      outcome: 'correct',
      chosen: 'state=a,transition=b',
    })
    assert.deepEqual(gradeSlots(check, { transition: 'c', state: 'a' }), {
      outcome: 'wrong',
      chosen: 'state=a,transition=c',
    })
    // The same chip twice (the no-JS selects allow it) is wrong somewhere.
    assert.equal(gradeSlots(check, { state: 'a', transition: 'a' })!.outcome, 'wrong')
  })

  test('feedback: each slot with its right chip, the misplaced whys, the fakeouts', ({
    assert,
  }) => {
    const check = slotsFromCard(CARD, 's')

    const wrong = slotsFeedback(check, 'wrong', 'state=c,transition=b')
    assert.deepEqual(
      wrong.slots.map((s) => [s.slot.id, s.placed?.id, s.right.id, s.correct]),
      [
        ['state', 'c', 'a', false],
        ['transition', 'b', 'b', true],
      ]
    )
    assert.deepEqual(
      wrong.misplaced.map((m) => [m.chip.id, m.slot.id]),
      [['c', 'state']]
    )
    assert.deepEqual(
      wrong.leftOut.map((c) => c.id),
      ['c']
    )

    const twice = slotsFeedback(check, 'wrong', 'state=b,transition=b')
    assert.deepEqual(
      twice.misplaced.map((m) => m.chip.id),
      ['b']
    )

    const gaveUp = slotsFeedback(check, 'gave_up', null)
    assert.deepEqual(
      gaveUp.slots.map((s) => [s.placed, s.correct]),
      [
        [null, false],
        [null, false],
      ]
    )
    assert.deepEqual(gaveUp.misplaced, [])
  })

  test('parsePlacement reads what gradeSlots stores', ({ assert }) => {
    assert.deepEqual(
      [...parsePlacement('state=a,transition=b')],
      [
        ['state', 'a'],
        ['transition', 'b'],
      ]
    )
    assert.equal(parsePlacement(null).size, 0)
  })
})
