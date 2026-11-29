import type { DiagramCard, Dp1dData, Dp2dData, FramesData } from '#types/content'

/**
 * Diagram cards (plan §12.5, D-110): the author gives the input, this computes
 * every step. One generator per kind:
 *
 * - `dp-1d`: dp[0..size−1] left to right; dp[i] = cellCost[i] + op over the
 *   offsets o with i − o ≥ 0 of (dp[i − o] + cost). Base cells are given and
 *   keep their value. A cell with no source is 0 for sum, ∞ / −∞ for min /
 *   max. With a cellCost, each column's cost shows above it (D-129).
 * - `dp-2d`: a table filled row by row, one cell per step (D-115): `paths`
 *   (above + left, 0 on blocked cells), `lcs` and 0/1 `knapsack`.
 * - `frames`: the author's own steps, with their own texts.
 *
 * Generated step texts are i18n messages (`messages.diagram.*`), so they read
 * in the UI's language, like drill explanations. Numbers go in as strings, so
 * nothing gets formatted by locale.
 */

export type CellState = 'empty' | 'filled' | 'current' | 'source' | 'blocked' | 'marked'

export interface DiagramCell {
  value: string
  state: CellState
  /** Where the current cell takes this one from: ↓ → ↘, −5, +7. */
  arrow: string | null
}

export interface StepMessage {
  key: string
  params: Record<string, string>
}

export type StepText = { messages: StepMessage[] } | { text: string; textEs: string | null }

export interface DiagramStep {
  rows: DiagramCell[][]
  text: StepText
}

export interface Diagram {
  kind: DiagramCard['kind']
  /** Labels left of each row (LCS letters, knapsack items, frame rows). */
  rowHeads: string[] | null
  /** Labels above each column. */
  colHeads: string[] | null
  /** Labels below each column (the indexes of a dp-1d vector). */
  colFoot: string[] | null
  steps: DiagramStep[]
}

type Value = number | null

const message = (key: string, params: Record<string, string | number> = {}): StepMessage => ({
  key: `messages.diagram.${key}`,
  params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
})

export function formatValue(value: Value): string {
  if (value === null) return ''
  if (value === Infinity) return '∞'
  if (value === -Infinity) return '−∞'
  return value < 0 ? `−${-value}` : String(value)
}

export function diagramFor(card: DiagramCard): Diagram {
  if (card.kind === 'dp-1d') return dp1d(card.data)
  if (card.kind === 'frames') return frames(card.data)
  return dp2d(card.data)
}

function dp1d(data: Dp1dData): Diagram {
  const { size, base, recurrence } = data
  const { op, offsets } = recurrence
  const cost = recurrence.cost ?? 0
  const cellCost = recurrence.cellCost ?? null
  const values: Value[] = Array.from({ length: size }, (_, i) =>
    String(i) in base ? base[String(i)] : null
  )

  const row = (current: number | null, sources: Map<number, string>) =>
    values.map((value, i) => ({
      value: formatValue(value),
      state: (i === current
        ? 'current'
        : sources.has(i)
          ? 'source'
          : value === null
            ? 'empty'
            : 'filled') as CellState,
      arrow: sources.get(i) ?? null,
    }))

  const baseCells = Object.keys(base)
    .map(Number)
    .sort((a, b) => a - b)
    .map((i) => `dp[${i}] = ${formatValue(base[String(i)])}`)
    .join(', ')
  const steps: DiagramStep[] = [
    { rows: [row(null, new Map())], text: { messages: [message('base', { cells: baseCells })] } },
  ]

  for (let i = 0; i < size; i++) {
    if (String(i) in base) continue
    const sources = offsets.filter((o) => i - o >= 0).map((o) => ({ from: i - o, offset: o }))
    const terms = sources.map(({ from }) => (values[from] as number) + cost)
    const own = cellCost?.[i] ?? 0
    const combined = !sources.length
      ? op === 'sum'
        ? 0
        : op === 'min'
          ? Infinity
          : -Infinity
      : op === 'sum'
        ? terms.reduce((a, b) => a + b, 0)
        : op === 'min'
          ? Math.min(...terms)
          : Math.max(...terms)
    const value = combined + own

    let text: StepMessage
    if (!sources.length && !(cellCost && op === 'sum')) {
      text = message('noSource', { cell: `dp[${i}]`, value: formatValue(value) })
    } else {
      const refs = sources.map(({ from }) => `dp[${from}]`)
      const known = sources.map(({ from }) => formatValue(values[from]))
      // The cell's own cost reads as c[i] in the formula, then as its number.
      const ownRef = cellCost ? `c[${i}] + ` : ''
      const ownValue = cellCost ? `${formatValue(own)} + ` : ''
      let formula: string
      if (!sources.length) {
        formula = `dp[${i}] = c[${i}] = ${formatValue(value)}`
      } else if (op === 'sum' && !cost) {
        formula =
          sources.length === 1 && !cellCost
            ? `dp[${i}] = ${refs[0]} = ${formatValue(value)}`
            : `dp[${i}] = ${ownRef}${refs.join(' + ')} = ${ownValue}${known.join(' + ')} = ${formatValue(value)}`
      } else if (op === 'sum') {
        formula = `dp[${i}] = ${ownRef}${refs.map((r) => `(${r} + ${cost})`).join(' + ')} = ${ownValue}${terms.map(formatValue).join(' + ')} = ${formatValue(value)}`
      } else {
        const plus = cost ? `${formatValue(cost)} + ` : ''
        formula = `dp[${i}] = ${ownRef}${plus}${op}(${refs.join(', ')}) = ${ownValue}${plus}${op}(${known.join(', ')}) = ${formatValue(value)}`
      }
      text = cellCost
        ? message('formulaCellCost', { formula, term: `c[${i}]`, cost: formatValue(own) })
        : message('formula', { formula })
    }
    values[i] = value
    const arrows = new Map(sources.map(({ from, offset }) => [from, `−${offset}`]))
    steps.push({ rows: [row(i, arrows)], text: { messages: [text] } })
  }

  const last = size - 1
  const final = steps[steps.length - 1].text as { messages: StepMessage[] }
  final.messages.push(message('answer', { cell: `dp[${last}]`, value: formatValue(values[last]) }))
  return {
    kind: 'dp-1d',
    rowHeads: null,
    colHeads: cellCost ? values.map((_, i) => `c=${formatValue(cellCost[i] ?? 0)}`) : null,
    colFoot: values.map((_, i) => String(i)),
    steps,
  }
}

interface Grid {
  values: Value[][]
  blocked?: boolean[][]
}

function gridRows(
  grid: Grid,
  current: [number, number] | null,
  sources: { r: number; c: number; arrow: string }[]
): DiagramCell[][] {
  return grid.values.map((row, r) =>
    row.map((value, c) => {
      const source = sources.find((s) => s.r === r && s.c === c)
      const isCurrent = current !== null && current[0] === r && current[1] === c
      let state: CellState
      if (grid.blocked?.[r][c]) state = 'blocked'
      else if (isCurrent) state = 'current'
      else if (source) state = 'source'
      else state = value === null ? 'empty' : 'filled'
      return {
        value: state === 'blocked' ? '✕' : formatValue(value),
        state,
        arrow: source?.arrow ?? null,
      }
    })
  )
}

const emptyGrid = (rows: number, cols: number): Value[][] =>
  Array.from({ length: rows }, () => Array<Value>(cols).fill(null))

function dp2d(data: Dp2dData): Diagram {
  if (data.recurrence === 'paths') return paths(data.grid)
  if (data.recurrence === 'lcs') return lcs(data.a, data.b)
  return knapsack(data.items, data.capacity)
}

function paths(input: string[]): Diagram {
  const R = input.length
  const C = input[0].length
  const blocked = input.map((line) => [...line].map((ch) => ch === '*'))
  const values = emptyGrid(R, C)
  const grid = { values, blocked }

  values[0][0] = blocked[0][0] ? 0 : 1
  const steps: DiagramStep[] = [
    {
      rows: gridRows(grid, [0, 0], []),
      text: {
        messages: [blocked[0][0] ? message('pathsBlocked', { r: 0, c: 0 }) : message('pathsBase')],
      },
    },
  ]
  for (let r = 0; r < R; r++) {
    for (let c = 0; c < C; c++) {
      if (r === 0 && c === 0) continue
      const sources: { r: number; c: number; arrow: string }[] = []
      let text: StepMessage
      if (blocked[r][c]) {
        values[r][c] = 0
        text = message('pathsBlocked', { r, c })
      } else {
        const up = r > 0 ? (values[r - 1][c] as number) : 0
        const left = c > 0 ? (values[r][c - 1] as number) : 0
        if (r > 0) sources.push({ r: r - 1, c, arrow: '↓' })
        if (c > 0) sources.push({ r, c: c - 1, arrow: '→' })
        values[r][c] = up + left
        const cell = `dp[${r}][${c}]`
        text =
          r > 0 && c > 0
            ? message('pathsBoth', { cell, up, left, value: up + left })
            : r > 0
              ? message('pathsUp', { cell, up, value: up })
              : message('pathsLeft', { cell, left, value: left })
      }
      steps.push({ rows: gridRows(grid, [r, c], sources), text: { messages: [text] } })
    }
  }
  answer2d(steps, `dp[${R - 1}][${C - 1}]`, values[R - 1][C - 1])
  return { kind: 'dp-2d', rowHeads: null, colHeads: null, colFoot: null, steps }
}

function lcs(a: string, b: string): Diagram {
  const n = a.length
  const m = b.length
  const values = emptyGrid(n + 1, m + 1)
  for (let i = 0; i <= n; i++) values[i][0] = 0
  for (let j = 0; j <= m; j++) values[0][j] = 0
  const grid = { values }

  const steps: DiagramStep[] = [
    { rows: gridRows(grid, null, []), text: { messages: [message('lcsBase')] } },
  ]
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const x = a[i - 1]
      const y = b[j - 1]
      let text: StepMessage
      let sources: { r: number; c: number; arrow: string }[]
      if (x === y) {
        values[i][j] = (values[i - 1][j - 1] as number) + 1
        sources = [{ r: i - 1, c: j - 1, arrow: '↘' }]
        text = message('lcsMatch', { x, value: values[i][j] as number })
      } else {
        const up = values[i - 1][j] as number
        const left = values[i][j - 1] as number
        values[i][j] = Math.max(up, left)
        sources = [
          { r: i - 1, c: j, arrow: '↓' },
          { r: i, c: j - 1, arrow: '→' },
        ]
        text = message('lcsMismatch', { x, y, up, left, value: values[i][j] as number })
      }
      steps.push({ rows: gridRows(grid, [i, j], sources), text: { messages: [text] } })
    }
  }
  const final = steps[steps.length - 1].text as { messages: StepMessage[] }
  final.messages.push(message('lcsAnswer', { value: formatValue(values[n][m]) }))
  return {
    kind: 'dp-2d',
    rowHeads: ['∅', ...a],
    colHeads: ['∅', ...b],
    colFoot: null,
    steps,
  }
}

function knapsack(items: { weight: number; value: number }[], capacity: number): Diagram {
  const n = items.length
  const values = emptyGrid(n + 1, capacity + 1)
  for (let c = 0; c <= capacity; c++) values[0][c] = 0
  const grid = { values }

  const steps: DiagramStep[] = [
    { rows: gridRows(grid, null, []), text: { messages: [message('knapsackBase')] } },
  ]
  for (let i = 1; i <= n; i++) {
    const { weight, value } = items[i - 1]
    for (let c = 0; c <= capacity; c++) {
      const skip = values[i - 1][c] as number
      const sources = [{ r: i - 1, c, arrow: '↓' }]
      const cell = `dp[${i}][${c}]`
      let text: StepMessage
      if (weight > c) {
        values[i][c] = skip
        text = message('knapsackNoFit', { item: i, weight, c, cell, value: skip })
      } else {
        const before = values[i - 1][c - weight] as number
        const take = before + value
        values[i][c] = Math.max(skip, take)
        sources.push({ r: i - 1, c: c - weight, arrow: `+${value}` })
        text = message('knapsackFit', {
          cell,
          skip,
          before,
          gain: value,
          take,
          value: values[i][c] as number,
        })
      }
      steps.push({ rows: gridRows(grid, [i, c], sources), text: { messages: [text] } })
    }
  }
  answer2d(steps, `dp[${n}][${capacity}]`, values[n][capacity])
  return {
    kind: 'dp-2d',
    rowHeads: ['—', ...items.map((item) => `(${item.weight}, ${item.value})`)],
    colHeads: Array.from({ length: capacity + 1 }, (_, c) => `c=${c}`),
    colFoot: null,
    steps,
  }
}

function answer2d(steps: DiagramStep[], cell: string, value: Value) {
  const final = steps[steps.length - 1].text as { messages: StepMessage[] }
  final.messages.push(message('answer', { cell, value: formatValue(value) }))
}

function frames(data: FramesData): Diagram {
  return {
    kind: 'frames',
    rowHeads: data.rows ?? null,
    colHeads: null,
    colFoot: null,
    steps: data.frames.map((frame) => ({
      rows: frame.cells.map((row, r) =>
        row.map((value, c) => {
          const marked = (frame.mark ?? []).some(([mr, mc]) => mr === r && mc === c)
          return {
            value: value === null ? '' : typeof value === 'number' ? formatValue(value) : value,
            state: (marked ? 'marked' : value === null ? 'empty' : 'filled') as CellState,
            arrow: null,
          }
        })
      ),
      text: { text: frame.text, textEs: frame.es ?? null },
    })),
  }
}
