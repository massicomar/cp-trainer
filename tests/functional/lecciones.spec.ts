import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import contentConfig from '#config/content'
import CardAttempt from '#models/card_attempt'
import Layer from '#models/layer'
import Lesson from '#models/lesson'
import Player from '#models/player'
import Problem from '#models/problem'
import Unit from '#models/unit'
import type User from '#models/user'
import Accounts from '#services/accounts'
import LessonFlow from '#services/lesson_flow'
import UnitLessons from '#services/unit_lessons'
import { syncFixtureContent } from '#tests/helpers/content_fixture'

async function signIn(name = 'ada'): Promise<User> {
  const accounts = await app.container.make(Accounts)
  return accounts.signIn(
    { provider: 'dev', providerId: name, username: name, displayName: null, avatarUrl: null },
    null
  )
}

async function startUnit(client: ApiClient, user: User, unitId: string) {
  const response = await client
    .post(`/aprender/${unitId}/empezar`)
    .loginAs(user)
    .withCsrfToken()
    .redirects(0)
  response.assertStatus(302)
  const id = Number(response.header('location')?.match(/^\/lessons\/(\d+)$/)?.[1])
  return Lesson.findOrFail(id)
}

async function current(lesson: Lesson) {
  await lesson.refresh()
  const flow = await app.container.make(LessonFlow)
  const state = await flow.state(lesson)
  if (!state) throw new Error('the lesson is done')
  return state
}

/** A lesson action as HTMX sends it; returns the response. */
function post(
  client: ApiClient,
  user: User,
  lesson: Lesson,
  action: string,
  form: Record<string, string> = {}
) {
  return client
    .post(`/lessons/${lesson.id}/${action}`)
    .loginAs(user)
    .header('hx-request', 'true')
    .form(form)
    .withCsrfToken()
}

/** The card on screen and the step token its forms carry. */
async function card(lesson: Lesson) {
  const state = await current(lesson)
  if (state.type !== 'card') throw new Error(`expected a card, got a ${state.type}`)
  return state
}

async function answerCard(client: ApiClient, user: User, lesson: Lesson, right: boolean) {
  const state = await card(lesson)
  const option = state.question!.options.find((o) => (o.role === 'correct') === right)!
  return post(client, user, lesson, 'answer', { step: state.stepToken, option: option.id })
}

async function next(client: ApiClient, user: User, lesson: Lesson) {
  const state = await current(lesson)
  return post(client, user, lesson, 'continue', { step: state.stepToken })
}

test.group('Lecciones · lines', (group) => {
  group.each.setup(async () => {
    const truncate = await testUtils.db().truncate()
    await syncFixtureContent()
    return async () => {
      contentConfig.includeDrafts = false
      await truncate()
    }
  })

  test('the home lists the lines that have lessons', async ({ client }) => {
    const user = await signIn()
    const response = await client.get('/').loginAs(user)

    response.assertTextIncludes('href="/aprender/dp"')
    response.assertTextIncludes('0 of 1 learned')
  })

  test('with drafts off only ready lessons show; with drafts on, drafts too (D-117)', async ({
    client,
    assert,
  }) => {
    const user = await signIn()

    const off = await client.get('/aprender/dp').loginAs(user)
    off.assertStatus(200)
    off.assertTextIncludes('Linear / 1D DP')
    assert.notInclude(off.text(), 'Coin change')
    const blocked = await client
      .post('/aprender/dp.coin-change/empezar')
      .loginAs(user)
      .withCsrfToken()
      .redirects(0)
    blocked.assertStatus(404)

    contentConfig.includeDrafts = true
    const on = await client.get('/aprender/dp').loginAs(user)
    on.assertTextIncludes('Coin change')
    on.assertTextIncludes('Draft')
    on.assertTextIncludes('0 of 2 learned')
  })

  test('Lecciones need an account', async ({ client }) => {
    const response = await client.get('/aprender/dp').redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/entrar')
  })

  test('a line without lessons is not found', async ({ client }) => {
    const user = await signIn()
    const response = await client.get('/aprender/graphs').loginAs(user)

    response.assertStatus(404)
  })
})

test.group('Lecciones · playing a lesson', (group) => {
  group.each.setup(async () => {
    const truncate = await testUtils.db().truncate()
    await syncFixtureContent()
    return async () => {
      contentConfig.includeDrafts = false
      await truncate()
    }
  })

  test('one item per card, in order', async ({ client, assert }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.linear')

    assert.equal(lesson.mode, 'unit')
    assert.equal(lesson.unitId, 'dp.linear')
    assert.deepEqual(lesson.items, [
      { type: 'card', key: 'idea' },
      { type: 'card', key: 'stairs' },
      { type: 'card', key: 'trace' },
      { type: 'card', key: 'drill' },
      { type: 'card', key: 'signals' },
      { type: 'card', key: 'recap' },
    ])
    // Starting again resumes the open lesson.
    const again = await startUnit(client, user, 'dp.linear')
    assert.equal(again.id, lesson.id)
  })

  test('plays end to end: a missed question comes back, then the station is learned', async ({
    client,
    assert,
  }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.linear')

    // Idea: Markdown, rendered.
    const page = await client.get(`/lessons/${lesson.id}`).loginAs(user)
    page.assertTextIncludes('<strong>A DP</strong>')
    page.assertTextIncludes('<code>dp[i]</code>')

    // A card you read moves on only with its own step token.
    await post(client, user, lesson, 'continue')
    await lesson.refresh()
    assert.equal(lesson.cursorItem, 0)
    await next(client, user, lesson)
    const stale = await post(client, user, lesson, 'continue', { step: '0.0' })
    stale.assertTextIncludes('Diagram')
    await lesson.refresh()
    assert.equal(lesson.cursorItem, 1)

    // The diagram, then the question, missed.
    await next(client, user, lesson)
    const wrong = await answerCard(client, user, lesson, false)
    wrong.assertTextIncludes('Not quite')
    await lesson.refresh()
    assert.deepEqual(lesson.items[6], { type: 'card', key: 'trace', review: true })

    // The drill, right; signals; the recap says Continue, not Finish.
    await next(client, user, lesson)
    await answerCard(client, user, lesson, true)
    await next(client, user, lesson)
    await next(client, user, lesson)
    const recap = await card(lesson)
    assert.equal(recap.card.type, 'recap')
    assert.equal(recap.next, 'continue')

    // The missed question comes back; right this time, so the lesson can end.
    const review = await next(client, user, lesson)
    review.assertTextIncludes('The questions you missed come back')
    review.assertTextIncludes('Review')
    const right = await answerCard(client, user, lesson, true)
    right.assertTextIncludes('Finish lesson')
    const end = await next(client, user, lesson)
    end.assertHeader('hx-redirect', `/lessons/${lesson.id}/summary`)

    await lesson.refresh()
    assert.equal(lesson.status, 'done')
    const attempts = await CardAttempt.query().where('lesson_id', lesson.id).orderBy('item_index')
    assert.deepEqual(
      attempts.map((a) => [a.itemIndex, a.cardKey, a.outcome]),
      [
        [2, 'trace', 'wrong'],
        [3, 'drill', 'correct'],
        [6, 'trace', 'correct'],
      ]
    )

    const summary = await client.get(`/lessons/${lesson.id}/summary`).loginAs(user)
    summary.assertTextIncludes('Station learned')
    summary.assertTextIncludes('1 of 2 questions right the first time.')
    summary.assertTextIncludes('1 came back at the end')

    const line = await client.get('/aprender/dp').loginAs(user)
    line.assertTextIncludes('1 of 1 learned')
    line.assertTextIncludes('Do it again')
  })

  test('give up on a question brings it back; cards are not skipped', async ({
    client,
    assert,
  }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.linear')
    await next(client, user, lesson)
    await next(client, user, lesson)

    await post(client, user, lesson, 'skip')
    await lesson.refresh()
    assert.equal(lesson.cursorItem, 2)

    const state = await card(lesson)
    await post(client, user, lesson, 'give-up', { step: state.stepToken })
    await lesson.refresh()
    assert.deepEqual(lesson.items[6], { type: 'card', key: 'trace', review: true })
    const attempt = await CardAttempt.findByOrFail('lesson_id', lesson.id)
    assert.equal(attempt.outcome, 'gave_up')
  })

  test('Back returns to the previous card as it was left', async ({ client, assert }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.linear')
    await next(client, user, lesson)
    await next(client, user, lesson)
    await answerCard(client, user, lesson, true)
    await next(client, user, lesson)

    const drill = await card(lesson)
    assert.isTrue(drill.canGoBack)
    const back = await post(client, user, lesson, 'back', { step: drill.stepToken })

    back.assertTextIncludes('Correct.')
    const question = await card(lesson)
    assert.equal(question.card.key, 'trace')
    assert.isNotNull(question.feedback)
    // The first card has nothing before it.
    const first = await startUnit(client, await signIn('bea'), 'dp.linear')
    const opening = await card(first)
    assert.isFalse(opening.canGoBack)
  })

  test('a diagram step from ?step=, with its generated text', async ({ client }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.linear')
    await next(client, user, lesson)

    const page = await client.get(`/lessons/${lesson.id}?step=2`).loginAs(user)

    page.assertTextIncludes('Step 3 of 5')
    page.assertTextIncludes('dp[3] = dp[2] + dp[1] = 2 + 1 = 3.')
    page.assertTextIncludes(`href="/lessons/${lesson.id}?step=3"`)
    const spanish = await client
      .get(`/lessons/${lesson.id}?step=4`)
      .loginAs(user)
      .withPlainCookie('locale', 'es')
    spanish.assertTextIncludes('Paso 5 de 5')
    spanish.assertTextIncludes('Respuesta: dp[5] = 8.')
    spanish.assertTextIncludes('Escalones de a 1 o 2')
  })

  test('cards read in Spanish, option by option, falling back to English', async ({ client }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.linear')
    await next(client, user, lesson)
    await next(client, user, lesson)
    await answerCard(client, user, lesson, false)

    const page = await client
      .get(`/lessons/${lesson.id}`)
      .loginAs(user)
      .withPlainCookie('locale', 'es')

    page.assertTextIncludes('¿cuánto vale <code>dp[5]</code>?')
    page.assertTextIncludes('Ese es dp[4].')
  })

  test('"Report a problem" on a card names the lesson file and the card', async ({
    client,
    assert,
  }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.linear')

    const response = await client
      .get(`/lessons/${lesson.id}/report?step=0.0`)
      .loginAs(user)
      .redirects(0)

    response.assertStatus(302)
    const query = new URL(response.header('location')!).searchParams
    assert.equal(query.get('problem'), 'units/dp/linear.json')
    assert.equal(query.get('layer'), 'card idea')
    assert.equal(query.get('title'), 'Report: lesson dp.linear (idea)')
  })
})

test.group('Lecciones · apply', (group) => {
  group.each.setup(async () => {
    const truncate = await testUtils.db().truncate()
    await syncFixtureContent()
    contentConfig.includeDrafts = true
    return async () => {
      contentConfig.includeDrafts = false
      await truncate()
    }
  })

  /** Walks a lesson to its first apply problem. */
  async function toApply(client: ApiClient, user: User, lesson: Lesson) {
    for (let guard = 0; guard < 10; guard++) {
      const state = await current(lesson)
      if (state.type === 'problem') return state
      if (state.type === 'card' && state.question && !state.feedback) {
        await answerCard(client, user, lesson, true)
      }
      await next(client, user, lesson)
    }
    throw new Error('no apply problem')
  }

  test('only this lesson learned: the technique question is skipped (D-115)', async ({
    client,
    assert,
  }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.coin-change')
    assert.deepEqual(lesson.items[2], {
      type: 'problem',
      id: 'fx-coins',
      techniques: ['dp.coin-change'],
    })

    const state = await toApply(client, user, lesson)

    if (state.type !== 'problem') throw new Error('expected a problem')
    assert.equal(state.question.layer.kind, 'dp-state')
    assert.equal(state.stepCount, 2)
    const page = await client.get(`/lessons/${lesson.id}`).loginAs(user)
    page.assertTextIncludes('Apply · Problem 1 of 1')
  })

  test('with Linear learned, the options are the line’s learned techniques + this one', async ({
    client,
    assert,
  }) => {
    const user = await signIn()
    const player = await Player.findByOrFail('user_id', user.id)
    await Lesson.create({
      playerId: player.id,
      mode: 'unit',
      unitId: 'dp.linear',
      subjectIds: ['dp'],
      tiers: [],
      includeCommunity: true,
      includeDrills: false,
      techniqueIds: null,
      drillKinds: null,
      drillsOnly: false,
      problemIds: [],
      items: [],
      cursorItem: 0,
      cursorLayer: 0,
      layerStartedAt: DateTime.now(),
      status: 'done',
      finishedAt: DateTime.now(),
    })
    const units = await app.container.make(UnitLessons)
    assert.deepEqual(await units.learnedTechniques(player.id, 'dp'), ['dp.linear'])

    const lesson = await startUnit(client, user, 'dp.coin-change')
    const state = await toApply(client, user, lesson)

    if (state.type !== 'problem') throw new Error('expected a problem')
    assert.equal(state.question.layer.kind, 'technique')
    assert.sameMembers(
      state.question.options.map((o) => o.id),
      ['dp.coin-change', 'dp.linear']
    )
    // No subject question in a lesson.
    assert.equal(state.stepCount, 3)
  })

  test('in Spanish, the problem shows its Spanish statement, prompts and options (D-116)', async ({
    client,
  }) => {
    await Problem.query().where('id', 'fx-coins').update({ summaryEs: 'Dados valores de monedas…' })
    const layer = await Layer.findOrFail('fx-coins:dp-state')
    layer.promptEs = '¿Qué debería representar el estado?'
    layer.options = layer.options!.map((o) => ({ ...o, textEs: `ES ${o.text}` }))
    await layer.save()

    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.coin-change')
    await toApply(client, user, lesson)

    const es = await client
      .get(`/lessons/${lesson.id}`)
      .loginAs(user)
      .withPlainCookie('locale', 'es')
    es.assertTextIncludes('Aplica · Problema 1 de 1')
    es.assertTextIncludes('<div class="problem__summary" lang="es">Dados valores de monedas…</div>')
    // The apply step credits its statement like a round does (D-135).
    es.assertTextIncludes('traducción nuestra')
    es.assertTextIncludes('¿Qué debería representar el estado?')
    es.assertTextIncludes('ES dp[s] = fewest coins summing to s')

    const en = await client.get(`/lessons/${lesson.id}`).loginAs(user)
    en.assertTextIncludes('Given coin values and a target sum')
    en.assertTextIncludes('What should the DP state represent?')
  })

  test('rounds show the Spanish statement too', async ({ client, assert }) => {
    await Problem.query().update({ summaryEs: 'ENUNCIADO EN ESPAÑOL' })
    const response = await client
      .post('/lessons')
      .form({ 'subjects[]': ['graphs'], 'tiers[]': ['hard'], 'problems': 'all', 'drills': 'off' })
      .withCsrfToken()
      .redirects(0)
    const pid = response.cookie('pid')!.value
    const location = response.header('location')!

    const es = await client.get(location).withCookie('pid', pid).withPlainCookie('locale', 'es')
    es.assertTextIncludes('ENUNCIADO EN ESPAÑOL')
    const en = await client.get(location).withCookie('pid', pid)
    assert.notInclude(en.text(), 'ENUNCIADO EN ESPAÑOL')
  })

  test('a lesson whose unit left the repo still finishes', async ({ client, assert }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.linear')
    await Unit.query()
      .where('id', 'dp.linear')
      .update({ cards: JSON.stringify([]) })

    const page = await client.get(`/lessons/${lesson.id}`).loginAs(user).redirects(0)

    page.assertStatus(302)
    await lesson.refresh()
    assert.equal(lesson.status, 'done')
  })
})

test.group('Lecciones · slots (D-128)', (group) => {
  group.each.setup(async () => {
    const truncate = await testUtils.db().truncate()
    await syncFixtureContent()
    contentConfig.includeDrafts = true
    return async () => {
      contentConfig.includeDrafts = false
      await truncate()
    }
  })

  /** Plays the lesson right up to the card `key` (fixture dp.coin-change). */
  async function toCard(client: ApiClient, user: User, lesson: Lesson, key: string) {
    for (let guard = 0; guard < 12; guard++) {
      const state = await current(lesson)
      if (state.type === 'card' && state.card.key === key) return state
      if (state.type === 'card' && state.question && !state.feedback) {
        await answerCard(client, user, lesson, true)
      }
      if (state.type === 'problem' && !state.attempt) {
        const option = state.question.options.find((o) => o.role === 'correct')!
        await post(client, user, lesson, 'answer', { step: state.stepToken, option: option.id })
      }
      await next(client, user, lesson)
    }
    throw new Error(`no card ${key}`)
  }

  const RIGHT = { state: 'a', transition: 'b', base: 'c' }
  // The fakeout in State, the state chip left out.
  const WRONG = { state: 'd', transition: 'b', base: 'c' }

  function placeForm(step: string, place: Record<string, string>) {
    return {
      step,
      ...Object.fromEntries(Object.entries(place).map(([slot, chip]) => [`place[${slot}]`, chip])),
    }
  }

  test('right: every slot holds its own chip, and the fakeout is left out', async ({
    client,
    assert,
  }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.coin-change')
    const state = await toCard(client, user, lesson, 'parts')

    const page = await client.get(`/lessons/${lesson.id}`).loginAs(user)
    page.assertTextIncludes('Sort the pieces')
    page.assertTextIncludes('Put each piece of the coin DP in its box.')
    page.assertTextIncludes('Pick the piece for each box. One piece goes nowhere.')
    // Whitespace-tolerant: the formatter puts attributes and text on their own lines.
    assert.match(page.text(), /name="place\[base\]"\s+required/)
    assert.match(
      page.text(),
      /<option value="b" lang="en">\s*dp\[s\] = 1 \+ min\(dp\[s − c\]\)\s*<\/option>/
    )
    page.assertTextIncludes('data-chip="d"')

    const right = await post(client, user, lesson, 'answer', placeForm(state.stepToken, RIGHT))

    right.assertTextIncludes('Correct.')
    right.assertTextIncludes('The answer is read at <strong>dp[x]</strong>')
    right.assertTextIncludes('Goes nowhere:')
    assert.notInclude(right.text(), 'Goes here')
    const attempt = await CardAttempt.query()
      .where('lesson_id', lesson.id)
      .where('card_key', 'parts')
      .firstOrFail()
    assert.deepEqual([attempt.outcome, attempt.chosen], ['correct', 'state=a,transition=b,base=c'])
    await lesson.refresh()
    assert.lengthOf(lesson.items, 6)
  })

  test('wrong: the right arrangement and the whys, then it comes back until it is right', async ({
    client,
    assert,
  }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.coin-change')
    const state = await toCard(client, user, lesson, 'parts')

    const wrong = await post(client, user, lesson, 'answer', placeForm(state.stepToken, WRONG))

    wrong.assertTextIncludes('Not quite')
    wrong.assertTextIncludes('Goes here')
    wrong.assertTextIncludes('where the answer is read, not a base case.')
    // Only the misplaced chip explains itself.
    assert.notInclude(wrong.text(), 'It builds a cell from smaller ones.')
    await lesson.refresh()
    assert.deepEqual(lesson.items[6], { type: 'card', key: 'parts', review: true })

    // The cellCost diagram next, then the recap, then the slots card again.
    await next(client, user, lesson)
    const diagram = await client.get(`/lessons/${lesson.id}?step=3`).loginAs(user)
    diagram.assertTextIncludes('c=10')
    diagram.assertTextIncludes(
      'dp[3] = c[3] + min(dp[2], dp[1]) = 10 + min(10, 1) = 11. c[3] = 10 is this cell’s own cost, added once.'
    )
    await next(client, user, lesson)
    await next(client, user, lesson)
    const review = await card(lesson)
    assert.equal(review.card.key, 'parts')
    assert.isTrue(review.review)
    assert.isNull(review.slotsFeedback)

    const right = await post(client, user, lesson, 'answer', placeForm(review.stepToken, RIGHT))
    right.assertTextIncludes('Finish lesson')
    const end = await next(client, user, lesson)
    end.assertHeader('hx-redirect', `/lessons/${lesson.id}/summary`)

    // It counts as a question: the greedy one right, the slots card not.
    const summary = await client.get(`/lessons/${lesson.id}/summary`).loginAs(user)
    summary.assertTextIncludes('1 of 2 questions right the first time.')
    summary.assertTextIncludes('1 came back at the end')
  })

  test('in Spanish field by field, falling back to English', async ({ client, assert }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.coin-change')
    const state = await toCard(client, user, lesson, 'parts')

    const es = () =>
      client.get(`/lessons/${lesson.id}`).loginAs(user).withPlainCookie('locale', 'es')
    const page = await es()
    page.assertTextIncludes('Ubica las piezas')
    page.assertTextIncludes('Pon cada pieza de la DP de monedas en su casilla.')
    page.assertTextIncludes('Elige la pieza de cada casilla. Una pieza no va en ninguna.')
    page.assertTextIncludes('Estado')
    page.assertTextIncludes('Transición')
    // The untranslated box label stays English (whitespace-tolerant, like above).
    assert.match(page.text(), /lang="en"\s*>\s*Base case/)
    page.assertTextIncludes('<code>dp[s]</code> = mínimo de monedas que suman s')
    page.assertTextIncludes('<code>dp[s] = 1 + min(dp[s − c])</code>')
    page.assertTextIncludes('Comprobar')

    await post(client, user, lesson, 'answer', placeForm(state.stepToken, WRONG))
    const answered = await es()
    answered.assertTextIncludes('Ahí se lee la respuesta; no es un caso base.')
    answered.assertTextIncludes('Va aquí')
    answered.assertTextIncludes('No va en ninguna:')
    answered.assertTextIncludes('La respuesta se lee en <strong>dp[x]</strong>')
  })

  test('without JavaScript the selects post a plain form; an incomplete one is not graded', async ({
    client,
    assert,
  }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.coin-change')
    const state = await toCard(client, user, lesson, 'parts')
    const plain = (form: Record<string, string>) =>
      client
        .post(`/lessons/${lesson.id}/answer`)
        .loginAs(user)
        .form(form)
        .withCsrfToken()
        .redirects(0)

    const incomplete = await plain(placeForm(state.stepToken, { state: 'a', transition: 'b' }))
    incomplete.assertStatus(302)
    const none = await CardAttempt.query().where('lesson_id', lesson.id).where('card_key', 'parts')
    assert.lengthOf(none, 0)

    const full = await plain(placeForm(state.stepToken, RIGHT))
    full.assertStatus(302)
    full.assertHeader('location', `/lessons/${lesson.id}`)
    const page = await client.get(`/lessons/${lesson.id}`).loginAs(user)
    page.assertTextIncludes('Correct.')
    // A repeated submit doesn't record twice.
    await plain(placeForm(state.stepToken, WRONG))
    const attempts = await CardAttempt.query()
      .where('lesson_id', lesson.id)
      .where('card_key', 'parts')
    assert.lengthOf(attempts, 1)
  })

  test('giving up shows the arrangement and brings it back; Report names the card', async ({
    client,
    assert,
  }) => {
    const user = await signIn()
    const lesson = await startUnit(client, user, 'dp.coin-change')
    const state = await toCard(client, user, lesson, 'parts')

    const gaveUp = await post(client, user, lesson, 'give-up', { step: state.stepToken })

    gaveUp.assertTextIncludes('Goes here')
    await lesson.refresh()
    assert.deepEqual(lesson.items[6], { type: 'card', key: 'parts', review: true })
    const attempt = await CardAttempt.query()
      .where('lesson_id', lesson.id)
      .where('card_key', 'parts')
      .firstOrFail()
    assert.deepEqual([attempt.outcome, attempt.chosen], ['gave_up', null])

    const report = await client
      .get(`/lessons/${lesson.id}/report?step=${state.stepToken}`)
      .loginAs(user)
      .redirects(0)
    const query = new URL(report.header('location')!).searchParams
    assert.equal(query.get('problem'), 'units/dp/coin-change.json')
    assert.equal(query.get('layer'), 'card parts')
  })
})
