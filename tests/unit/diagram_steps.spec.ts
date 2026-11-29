import { test } from '@japa/runner'
import { diagramFor, type Diagram, type DiagramStep } from '#services/diagram_steps'
import type { DiagramCard } from '#types/content'

const card = (kind: DiagramCard['kind'], data: unknown) =>
  ({ type: 'diagram', key: 'd', kind, data, caption: 'c' }) as DiagramCard

const values = (step: DiagramStep) => step.rows.map((row) => row.map((cell) => cell.value))
const last = (diagram: Diagram) => diagram.steps[diagram.steps.length - 1]
const keys = (step: DiagramStep) =>
  'messages' in step.text
    ? step.text.messages.map((m) => m.key.replace('messages.diagram.', ''))
    : []

test.group('Diagram steps · dp-1d', () => {
  test('stairs: a base step, then one step per cell, ending with the answer', ({ assert }) => {
    const diagram = diagramFor(
      card('dp-1d', {
        size: 6,
        base: { 0: 1, 1: 1 },
        recurrence: { op: 'sum', offsets: [1, 2] },
      })
    )

    assert.lengthOf(diagram.steps, 5)
    assert.deepEqual(diagram.colFoot, ['0', '1', '2', '3', '4', '5'])
    assert.deepEqual(values(diagram.steps[0]), [['1', '1', '', '', '', '']])
    assert.deepEqual(diagram.steps[0].text, {
      messages: [{ key: 'messages.diagram.base', params: { cells: 'dp[0] = 1, dp[1] = 1' } }],
    })

    const third = diagram.steps[1]
    assert.deepEqual(
      third.rows[0].map((c) => [c.state, c.arrow]),
      [
        ['source', '−2'],
        ['source', '−1'],
        ['current', null],
        ['empty', null],
        ['empty', null],
        ['empty', null],
      ]
    )
    assert.deepEqual(third.text, {
      messages: [
        {
          key: 'messages.diagram.formula',
          params: { formula: 'dp[2] = dp[1] + dp[0] = 1 + 1 = 2' },
        },
      ],
    })

    assert.deepEqual(values(last(diagram)), [['1', '1', '2', '3', '5', '8']])
    assert.deepEqual(keys(last(diagram)), ['formula', 'answer'])
  })

  test('min with a cost: sources below 0 are skipped, unreachable cells are ∞', ({ assert }) => {
    const diagram = diagramFor(
      card('dp-1d', {
        size: 6,
        base: { 0: 0 },
        recurrence: { op: 'min', offsets: [2, 5], cost: 1 },
      })
    )

    assert.deepEqual(values(last(diagram)), [['0', '∞', '1', '∞', '2', '1']])
    const one = diagram.steps[1]
    assert.deepEqual(one.text, {
      messages: [{ key: 'messages.diagram.noSource', params: { cell: 'dp[1]', value: '∞' } }],
    })
    const five = last(diagram).text as { messages: { params: Record<string, string> }[] }
    assert.equal(
      five.messages[0].params.formula,
      'dp[5] = 1 + min(dp[3], dp[0]) = 1 + min(∞, 0) = 1'
    )
  })

  test('cellCost: each cell adds its own cost once; base cells keep their value', ({ assert }) => {
    const diagram = diagramFor(
      card('dp-1d', {
        size: 5,
        base: { 0: 0 },
        recurrence: { op: 'min', offsets: [1, 2], cellCost: [0, 1, 10, 10, 1] },
      })
    )

    assert.deepEqual(values(last(diagram)), [['0', '1', '10', '11', '11']])
    assert.deepEqual(diagram.colHeads, ['c=0', 'c=1', 'c=10', 'c=10', 'c=1'])
    assert.deepEqual(diagram.steps[3].text, {
      messages: [
        {
          key: 'messages.diagram.formulaCellCost',
          params: {
            formula: 'dp[3] = c[3] + min(dp[2], dp[1]) = 10 + min(10, 1) = 11',
            term: 'c[3]',
            cost: '10',
          },
        },
      ],
    })
    assert.deepEqual(keys(last(diagram)), ['formulaCellCost', 'answer'])
  })

  test('cellCost with sum, and with a source-less cell', ({ assert }) => {
    const diagram = diagramFor(
      card('dp-1d', {
        size: 4,
        base: { 1: 1 },
        recurrence: { op: 'sum', offsets: [2], cellCost: [5, 0, 2, 3] },
      })
    )
    // dp[0] has no source: 0 + 5. dp[2] = 2 + dp[0], dp[3] = 3 + dp[1].
    assert.deepEqual(values(last(diagram)), [['5', '1', '7', '4']])
    const first = diagram.steps[1].text as { messages: { params: Record<string, string> }[] }
    assert.equal(first.messages[0].params.formula, 'dp[0] = c[0] = 5')
    const second = diagram.steps[2].text as { messages: { params: Record<string, string> }[] }
    assert.equal(second.messages[0].params.formula, 'dp[2] = c[2] + dp[0] = 2 + 5 = 7')
  })

  test('without cellCost there are no column heads', ({ assert }) => {
    const diagram = diagramFor(
      card('dp-1d', { size: 3, base: { 0: 1 }, recurrence: { op: 'sum', offsets: [1] } })
    )
    assert.isNull(diagram.colHeads)
  })

  test('max with no source is −∞', ({ assert }) => {
    const diagram = diagramFor(
      card('dp-1d', { size: 3, base: { 0: 4 }, recurrence: { op: 'max', offsets: [2] } })
    )
    assert.deepEqual(values(last(diagram)), [['4', '−∞', '4']])
  })
})

test.group('Diagram steps · dp-2d', () => {
  test('paths: row by row, one cell per step, blocked cells are 0', ({ assert }) => {
    const diagram = diagramFor(card('dp-2d', { recurrence: 'paths', grid: ['...', '.*.', '...'] }))

    // The base step, then the 8 other cells.
    assert.lengthOf(diagram.steps, 9)
    assert.deepEqual(values(diagram.steps[0]), [
      ['1', '', ''],
      ['', '✕', ''],
      ['', '', ''],
    ])
    assert.deepEqual(keys(diagram.steps[4]), ['pathsBlocked'])
    assert.deepEqual(values(last(diagram)), [
      ['1', '1', '1'],
      ['1', '✕', '1'],
      ['1', '1', '2'],
    ])
    const final = last(diagram)
    assert.deepEqual(
      final.rows.flat().flatMap((c) => (c.arrow ? [c.arrow] : [])),
      ['↓', '→']
    )
    assert.deepEqual(keys(final), ['pathsBoth', 'answer'])
  })

  test('lcs: the empty prefixes as row and column 0, the answer in the corner', ({ assert }) => {
    const diagram = diagramFor(card('dp-2d', { recurrence: 'lcs', a: 'TRAIN', b: 'RATIO' }))

    assert.lengthOf(diagram.steps, 26)
    assert.deepEqual(diagram.rowHeads, ['∅', 'T', 'R', 'A', 'I', 'N'])
    assert.deepEqual(diagram.colHeads, ['∅', 'R', 'A', 'T', 'I', 'O'])
    assert.equal(last(diagram).rows[5][5].value, '3')
    assert.deepEqual(keys(last(diagram)), ['lcsMismatch', 'lcsAnswer'])
    // T (row 1) matches T (column 3): the diagonal.
    const match = diagram.steps[3]
    assert.deepEqual(keys(match), ['lcsMatch'])
    assert.equal(match.rows[0][2].arrow, '↘')
  })

  test('knapsack: skip or take each item, capacity by capacity', ({ assert }) => {
    const diagram = diagramFor(
      card('dp-2d', {
        recurrence: 'knapsack',
        items: [
          { weight: 3, value: 5 },
          { weight: 2, value: 3 },
          { weight: 1, value: 3 },
        ],
        capacity: 4,
      })
    )

    assert.lengthOf(diagram.steps, 1 + 3 * 5)
    assert.deepEqual(diagram.rowHeads, ['—', '(3, 5)', '(2, 3)', '(1, 3)'])
    assert.deepEqual(values(last(diagram))[3], ['0', '3', '3', '6', '8'])
    assert.deepEqual(keys(diagram.steps[1]), ['knapsackNoFit'])
    assert.deepEqual(keys(last(diagram)), ['knapsackFit', 'answer'])
  })
})

test.group('Diagram steps · frames', () => {
  test('the author’s frames, marks and texts, as they are', ({ assert }) => {
    const diagram = diagramFor(
      card('frames', {
        rows: ['a', 'tails'],
        frames: [
          { cells: [[3, 1], [3]], mark: [[1, 0]], text: 'Append 3.', es: 'Agrega 3.' },
          { cells: [[3, 1], [1]], mark: [[1, 0]], text: 'Replace it.' },
        ],
      })
    )

    assert.deepEqual(diagram.rowHeads, ['a', 'tails'])
    assert.deepEqual(values(diagram.steps[0]), [['3', '1'], ['3']])
    assert.equal(diagram.steps[0].rows[1][0].state, 'marked')
    assert.deepEqual(diagram.steps[0].text, { text: 'Append 3.', textEs: 'Agrega 3.' })
    assert.deepEqual(diagram.steps[1].text, { text: 'Replace it.', textEs: null })
  })
})
