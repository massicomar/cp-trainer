import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import ContentLoader from '#services/content_loader'
import { renderMathText } from '#services/math_text'
import { FIXTURE_DIR } from '#tests/helpers/content_fixture'

/**
 * Checks against the real cp-trainer-content checkout next to the app. They
 * run locally and skip in CI, where only this repo is checked out.
 */
const REPO = resolve(fileURLToPath(app.appRoot), '../cp-trainer-content')
const missing = !existsSync(join(REPO, 'taxonomy.json'))
const reason = 'cp-trainer-content is not checked out next to the app'

/** Every string in a JSON value, with where it is. */
function* strings(value: unknown, at: string): Generator<[string, string]> {
  if (typeof value === 'string') yield [at, value]
  else if (Array.isArray(value)) {
    for (const [i, v] of value.entries()) yield* strings(v, `${at}[${i}]`)
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) yield* strings(v, `${at}.${k}`)
  }
}

/** Drill complexities are bare LaTeX; the app wraps them in $…$ (drill_builder). */
function* drillFormulas(drills: any, file: string): Generator<[string, string]> {
  for (const [i, c] of (drills.complexities ?? []).entries()) {
    yield [`${file} complexities[${i}]`, c.label]
  }
  for (const [i, a] of (drills.algorithms ?? []).entries()) {
    for (const latex of [a.complexity, ...(a.wrong ?? [])])
      yield [`${file} algorithms[${i}]`, latex]
  }
}

test.group('Content repo checkout', () => {
  test('fixture schemas are copies of the repo schemas', async ({ assert }) => {
    for (const name of ['problem.schema.json', 'taxonomy.schema.json']) {
      const real = await readFile(join(REPO, 'schema', name), 'utf8')
      const copy = await readFile(join(FIXTURE_DIR, 'schema', name), 'utf8')
      assert.equal(copy, real, `${name} differs; run npm run fixtures:schema`)
    }
  }).skip(missing, reason)

  test('the real content validates', async ({ assert }) => {
    const result = await new ContentLoader().load(REPO)

    assert.deepEqual(result.ok ? [] : result.errors, [])
  }).skip(missing, reason)

  // An unknown command doesn't fail: KaTeX paints it red (#cc0000) with no
  // katex-error class, so look for both.
  test('every formula in the real content typesets', async ({ assert }) => {
    const failing: string[] = []
    const check = (where: string, text: string) => {
      const html = renderMathText(text)
      if (html.includes('katex-error') || html.includes('#cc0000')) {
        failing.push(`${where}: ${text}`)
      }
    }
    for (const dir of ['problems', 'units', 'courses', 'drills']) {
      const files = await readdir(join(REPO, dir), { recursive: true })
      for (const file of files.filter((f) => f.endsWith('.json'))) {
        const data = JSON.parse(await readFile(join(REPO, dir, file), 'utf8'))
        for (const [at, text] of strings(data, `${dir}/${file}`)) check(at, text)
        if (dir === 'drills') {
          for (const [at, latex] of drillFormulas(data, `${dir}/${file}`)) check(at, `$${latex}$`)
        }
      }
    }

    assert.deepEqual(failing, [])
  }).skip(missing, reason)
})
