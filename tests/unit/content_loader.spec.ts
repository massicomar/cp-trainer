import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from '@japa/runner'
import ContentLoader, { type LoadResult } from '#services/content_loader'
import { ContentFixture } from '#tests/helpers/content_fixture'

const BFS = 'problems/graphs/fx-bfs.json'
const COINS = 'problems/dp/fx-coins.json'

function errorsOf(result: LoadResult) {
  return result.ok ? [] : result.errors.map((e) => `${e.file}: ${e.message}`)
}

test.group('ContentLoader', (group) => {
  let fixture: ContentFixture
  const load = () => new ContentLoader().load(fixture.dir)

  group.each.setup(async () => {
    fixture = await ContentFixture.create()
    return () => fixture.cleanup()
  })

  test('loads valid content with relative paths and file hashes', async ({ assert }) => {
    const result = await load()

    assert.deepEqual(errorsOf(result), [])
    assert.isTrue(result.ok)
    if (!result.ok) return

    assert.lengthOf(result.content.taxonomy.subjects, 4)
    assert.sameMembers(
      result.content.problems.map(({ problem }) => problem.id),
      ['fx-coins', 'fx-longest-path', 'fx-bfs', 'fx-lottery']
    )
    const coins = result.content.problems.find(({ problem }) => problem.id === 'fx-coins')!
    assert.equal(coins.file, COINS)
    assert.match(coins.hash, /^[0-9a-f]{64}$/)
  })

  test('reports schema errors with the file they come from', async ({ assert }) => {
    await fixture.editJson(BFS, (p) => {
      delete p.explanation
      p.colour = 'blue'
    })

    const errors = errorsOf(await load())

    assert.isTrue(errors.some((e) => e.startsWith(BFS) && e.includes("'explanation'")))
    assert.isTrue(errors.some((e) => e.startsWith(BFS) && e.includes('"colour"')))
  })

  test('requires a real summary once a problem is ready', async ({ assert }) => {
    await fixture.editJson(BFS, (p) => (p.summary = ''))

    const errors = errorsOf(await load())

    assert.isTrue(errors.some((e) => e.startsWith(`${BFS}: schema /summary`)))
  })

  test('reports invalid JSON', async ({ assert }) => {
    await fixture.write(BFS, '{ "id": ')

    const errors = errorsOf(await load())

    assert.isTrue(errors.some((e) => e.startsWith(`${BFS}: invalid JSON`)))
  })

  test('reports references to things that do not exist', async ({ assert }) => {
    await fixture.editJson(COINS, (p) => {
      p.distractors.push('dp.nope')
      p.pairWith = ['fx-missing']
      p.appearsIn = ['nope']
    })

    const errors = errorsOf(await load())

    assert.includeMembers(errors, [
      `${COINS}: distractors: unknown technique dp.nope`,
      `${COINS}: pairWith: unknown problem fx-missing`,
      `${COINS}: appearsIn: unknown subject nope`,
    ])
  })

  test('checks answer roles', async ({ assert }) => {
    await fixture.editJson(BFS, (p) => {
      p.answers.techniques = [
        { id: 'dp.linear', role: 'intended' },
        { id: 'graphs.bfs', role: 'intended' },
      ]
    })
    await fixture.editJson(COINS, (p) => p.distractors.push('dp.linear'))

    const errors = errorsOf(await load())

    assert.includeMembers(errors, [
      `${BFS}: answers.techniques needs exactly one "intended"`,
      `${BFS}: technique dp.linear belongs to dp, which isn't in answers.subjects`,
      `${COINS}: distractor dp.linear is also a correct answer`,
    ])
  })

  test('checks extra layers', async ({ assert }) => {
    await fixture.editJson(COINS, (p) => {
      p.extraLayers[0].key = 'technique'
      p.extraLayers[1].accepted = ['a', 'b']
      p.extraLayers.push({ ...p.extraLayers[1], key: 'extra', accepted: ['z'] })
    })

    const errors = errorsOf(await load())

    assert.includeMembers(errors, [
      `${COINS}: layer key "technique" is reserved for the generated layer`,
      `${COINS}: layer dp-transition: every option is accepted`,
      `${COINS}: layer extra: accepted "z" is not an option`,
    ])
  })

  test('checks that the Spanish block only translates what exists', async ({ assert }) => {
    await fixture.editJson(COINS, (p) => {
      p.es.traps.push('otra')
      p.es.layers['dp-state'].why.z = 'no existe'
      p.es.layers.nope = { explanation: 'tampoco' }
    })

    const errors = errorsOf(await load())

    assert.sameMembers(errors, [
      `${COINS}: es.traps has 2 entries, traps has 1`,
      `${COINS}: es.layers.dp-state.why: no option z`,
      `${COINS}: es.layers: no extra layer with key nope`,
    ])
  })

  test('loads the drills', async ({ assert }) => {
    const result = await load()

    assert.isTrue(result.ok)
    if (!result.ok) return
    assert.equal(result.content.drills.bigO?.complexities.length, 10)
    assert.deepEqual(
      result.content.drills.subjects.map((s) => [s.file, s.drills.algorithms.length]),
      [['drills/graphs.json', 2]]
    )
  })

  test('checks drill files', async ({ assert }) => {
    await fixture.editJson('drills/big-o.json', (t) => (t.complexities[4].maxN = 1e7))
    await fixture.editJson('drills/graphs.json', (d) => {
      d.algorithms[0].wrong[1] = 'O(n+m)'
      d.algorithms.push({ ...d.algorithms[1] })
    })
    await fixture.writeJson('drills/other.json', {
      schemaVersion: 1,
      subject: 'other',
      algorithms: [
        { id: 'x', name: 'X', complexity: 'O(1)', wrong: ['a', 'b', 'c'], explanation: 'E' },
      ],
    })

    const errors = errorsOf(await load())

    assert.sameMembers(errors, [
      "drills/big-o.json: n2: maxN is larger than n-log-n's, which grows slower",
      'drills/graphs.json: bfs: a wrong option equals the right complexity',
      'drills/graphs.json: duplicate algorithm id dijkstra-heap',
      "drills/other.json: subject other is hidden; its drills can't be asked",
    ])
  })

  test('rejects duplicate problem ids', async ({ assert }) => {
    await fixture.writeJson('problems/graphs/fx-bfs-copy.json', await fixture.readJson(BFS))

    const errors = errorsOf(await load())

    assert.isTrue(errors.some((e) => e.includes('duplicate id fx-bfs')))
  })

  test('stops at a broken taxonomy', async ({ assert }) => {
    await fixture.editJson('taxonomy.json', (t) => delete t.subjects[0].name)

    const result = await load()

    assert.isFalse(result.ok)
    assert.isTrue(errorsOf(result).every((e) => e.startsWith('taxonomy.json')))
  })
})

test.group('ContentLoader · lessons (validate.ts check 10)', (group) => {
  let fixture: ContentFixture
  const load = () => new ContentLoader().load(fixture.dir)
  const LINEAR = 'units/dp/linear.json'
  const COIN = 'units/dp/coin-change.json'
  const COURSE = 'courses/dp.json'

  group.each.setup(async () => {
    fixture = await ContentFixture.create()
    return () => fixture.cleanup()
  })

  test('loads the courses and units', async ({ assert }) => {
    const result = await load()

    assert.deepEqual(errorsOf(result), [])
    if (!result.ok) return
    assert.deepEqual(
      result.content.courses.map((c) => c.subject),
      ['dp']
    )
    assert.sameMembers(
      result.content.units.map(({ unit, file }) => `${unit.id} ${file}`),
      [`dp.linear ${LINEAR}`, `dp.coin-change ${COIN}`]
    )
  })

  test('checks cards: keys, questions, drills, apply problems, diagrams', async ({ assert }) => {
    await fixture.editJson(LINEAR, (u) => {
      u.cards[1].data.base = { 7: 1 }
      u.cards[2].accepted = ['a', 'b', 'c']
      u.cards[2].es.why = { z: 'Nope.' }
      u.cards[3].algorithm = 'graphs:nope'
      u.cards[5].key = 'signals'
    })
    await fixture.editJson(COIN, (u) => {
      u.cards[2].problems = ['fx-bfs', 'fx-missing']
    })

    const errors = errorsOf(await load())

    assert.sameMembers(errors, [
      `${LINEAR}: card stairs: base index 7 is outside size 6`,
      `${LINEAR}: card trace: every option is accepted`,
      `${LINEAR}: card trace: es.why has no option z`,
      `${LINEAR}: card drill: unknown drill graphs:nope (drills/<subject>.json)`,
      `${LINEAR}: duplicate card key signals`,
      `${COIN}: card apply: fx-bfs's intended technique (graphs.bfs) isn't one of the unit's`,
      `${COIN}: card apply: unknown problem fx-missing`,
    ])
  })

  test('checks slots cards and cellCost (D-128)', async ({ assert }) => {
    await fixture.editJson(COIN, (u) => {
      const slots = u.cards[3]
      slots.chips[1].slot = 'nope'
      slots.chips[3].slot = 'base'
      slots.chips.push({ id: 'a', text: 'Again', slot: null, why: 'Twice.' })
      slots.es.slots.recurrence = 'Recurrencia'
      slots.es.why.z = 'Nada.'
      u.cards[4].data.recurrence.cellCost = [0, 1, 10]
    })

    const errors = errorsOf(await load())

    assert.sameMembers(errors, [
      `${COIN}: card parts: duplicate chip ids`,
      `${COIN}: card parts: chip b goes in slot "nope", which doesn't exist`,
      `${COIN}: card parts: slot transition has 0 chips; each slot takes exactly one`,
      `${COIN}: card parts: slot base has 2 chips; each slot takes exactly one`,
      `${COIN}: card parts: es.slots has no slot recurrence`,
      `${COIN}: card parts: es.why has no chip z`,
      `${COIN}: card cheapest: cellCost has 3 numbers, but size is 5`,
    ])
  })

  test('a ready unit needs ready apply problems, fully in Spanish (D-116)', async ({ assert }) => {
    await fixture.editJson(COIN, (u) => (u.status = 'ready'))
    await fixture.editJson(COINS, (p) => (p.status = 'draft'))

    const errors = errorsOf(await load())

    assert.sameMembers(errors, [
      `${COIN}: card apply: the unit is ready but fx-coins is a draft`,
      `${COIN}: card apply: the unit is ready but fx-coins has no Spanish summary, ` +
        'layers.dp-state.prompt, layers.dp-state.options (a, b), ' +
        'layers.dp-transition.prompt, layers.dp-transition.options (a, b), ' +
        'layers.dp-transition.explanation',
    ])
  })

  test('checks where units live and which courses list them', async ({ assert }) => {
    await fixture.editJson(COURSE, (c) => {
      c.sections[0].units = ['dp.linear', 'dp.nope']
      c.sections.push({ id: 'basico', name: 'Again', units: ['dp.linear'] })
    })
    await fixture.editJson(LINEAR, (u) => u.techniques.push('graphs.bfs'))

    const errors = errorsOf(await load())

    assert.sameMembers(errors, [
      `${LINEAR}: technique graphs.bfs belongs to graphs, not dp`,
      `${COURSE}: section basico: unknown unit dp.nope`,
      `${COURSE}: duplicate section id basico`,
      `${COURSE}: section basico: unit dp.linear is already in ${COURSE} (basico)`,
      `${COIN}: unit dp.coin-change isn't in any course (courses/<subject>.json)`,
    ])
  })

  test('reports schema errors without the if/then noise', async ({ assert }) => {
    await fixture.editJson(LINEAR, (u) => (u.cards[0].extra = true))
    await mkdir(join(fixture.dir, 'units/graphs'))
    await fixture.writeJson('units/graphs/bfs.json', {
      schemaVersion: 1,
      id: 'graphs.bfs',
      techniques: ['graphs.bfs'],
      status: 'draft',
      author: 'massicomar',
      cards: [{ type: 'idea', key: 'idea', md: 'BFS.' }],
    })

    const errors = errorsOf(await load())

    // The course doesn't also call the broken unit unknown.
    assert.sameMembers(errors, [
      `${LINEAR}: schema /cards/0 must NOT have additional properties ("extra")`,
      "units/graphs/bfs.json: unit graphs.bfs isn't in any course (courses/<subject>.json)",
    ])
  })
})
