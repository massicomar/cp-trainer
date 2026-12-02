import { readFile } from 'node:fs/promises'
import { test } from '@japa/runner'
import { extractProblem } from '#services/statement_extractors'

/**
 * Pages saved from the judges (Codeforces: its structure, trimmed). AtCoder and
 * SPOJ: their structure with text we wrote, since theirs can't be copied (D-139).
 */
const page = (name: string) =>
  readFile(new URL(`../fixtures/judges/${name}.html`, import.meta.url), 'utf8')

test.group('Statement extractors', () => {
  test('CSES: statement, Input/Output, constraints, title', async ({ assert }) => {
    const problem = extractProblem('CSES', await page('cses'))

    assert.equal(problem.title, 'Dice Combinations')
    assert.isTrue(problem.statement.startsWith('Your task is to count the number of ways'))
    assert.include(problem.statement, '\n\nInput\n\nThe only input line has an integer $n$.')
    assert.include(problem.statement, 'Print the number of ways modulo $10^9+7$.')
    assert.notInclude(problem.statement, 'Constraints')
    assert.notInclude(problem.statement, 'Example')
    assert.equal(problem.constraints, '$1 \\le n \\le 10^6$')
    assert.isNull(problem.difficulty)
  })

  test('AtCoder: English statement, input format, constraints, title without the letter', async ({
    assert,
  }) => {
    const problem = extractProblem('AtCoder', await page('atcoder'))

    assert.equal(problem.title, 'Frog 1')
    assert.include(problem.statement, '$|h_i - h_j|$')
    assert.include(problem.statement, '$N$\n$h_1$ $h_2$ $\\ldots$ $h_N$')
    assert.notInclude(problem.statement, 'Sample')
    assert.notInclude(problem.statement, 'テスト') // the Japanese version is skipped
    assert.equal(
      problem.constraints,
      'Every input value is an integer.; $2 \\leq N \\leq 10^5$; $1 \\leq h_i \\leq 10^4$'
    )
  })

  test('Kattis: statement, title and its own difficulty rating', async ({ assert }) => {
    const problem = extractProblem('Kattis', await page('kattis'))

    assert.equal(problem.title, 'Polygon Area')
    assert.isTrue(problem.statement.startsWith('Compute the area of a simple polygon'))
    assert.include(problem.statement, '($3 \\leq n \\leq 1\\, 000$)')
    assert.notInclude(problem.statement, 'CCW 50.0') // samples left out
    assert.deepEqual(problem.difficulty, { tier: 'easy', scale: 'kattis', value: '1.8' })
  })

  test('Codeforces: $$$ math becomes $, notes and samples left out', async ({ assert }) => {
    const problem = extractProblem('Codeforces', await page('codeforces'))

    assert.equal(problem.title, 'Boredom')
    assert.include(problem.statement, 'denote it $a_k$')
    assert.include(
      problem.statement,
      'Input\n\nThe first line contains integer $n$ ($1 \\le n \\le 10^5$)'
    )
    assert.notInclude(problem.statement, 'Note')
    assert.notInclude(problem.statement, '$$$')
  })

  test('Codeforces, old statements: <sup> and <sub> become math', ({ assert }) => {
    const html = `<div class="problem-statement"><div class="header"><div class="title">E. Old</div></div>
      <div><p>Given a<sub>1</sub>, a<sub>2</sub>, ..., a<sub>n</sub>, print the sum of a<sub>i</sub><sup>2</sup>.</p>
      <p>There are 2<sup>n</sup> values a<sub>1</sub>, ..., a<sub>2<sup>n</sup></sub>.</p></div>
      <div class="input-specification"><div class="section-title">Input</div>
      <p>The first line contains n (1 ≤ n ≤ 10<sup>5</sup>), the rest are up to 2·10<sup>9</sup>.</p></div></div>`
    const problem = extractProblem('Codeforces', html)

    assert.include(
      problem.statement,
      'Given $a_{1}$, $a_{2}$, ..., $a_{n}$, print the sum of $a_{i}^{2}$.'
    )
    assert.include(problem.statement, 'There are $2^{n}$ values $a_{1}$, ..., $a_{2^{n}}$.')
    assert.include(problem.statement, '(1 ≤ n ≤ $10^{5}$), the rest are up to 2·$10^{9}$.')
  })

  test('SPOJ: statement with Input / Output, example left out', async ({ assert }) => {
    const problem = extractProblem('SPOJ', await page('spoj'))

    assert.include(
      problem.statement,
      'The first line holds $T$, the number of test cases.\nEach of the next $T$ lines holds one $N$.'
    )
    assert.include(problem.statement, 'Output\n\nOne line per test case: YES or NO.')
    assert.notInclude(problem.statement, 'Example')
  })
})
