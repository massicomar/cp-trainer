import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { findOrCreatePlayer } from '#middleware/player_middleware'
import Lesson from '#models/lesson'
import type Unit from '#models/unit'
import Catalog from '#services/catalog'
import LessonFlow from '#services/lesson_flow'
import { problemReportUrl } from '#services/problem_reports'
import SessionSelection, { selectionQuery } from '#services/session_selection'
import UnitLessons from '#services/unit_lessons'
import type { Selection } from '#types/play'
import { createLessonValidator, customRoundValidator } from '#validators/create_lesson'

/**
 * The lesson pages. Every POST works with and without HTMX: HTMX requests get
 * the `#play` partial back (or an HX-Redirect at the end); plain form posts
 * redirect to the lesson page, which renders the same state.
 */
@inject()
export default class LessonsController {
  constructor(
    protected flow: LessonFlow,
    protected selection: SessionSelection,
    protected units: UnitLessons,
    protected catalog: Catalog
  ) {}

  async store(ctx: HttpContext) {
    const { request, response, session, i18n } = ctx
    const data = await request.validateUsing(createLessonValidator)
    const subjects = await this.selection.visibleSubjects()
    const selection = this.selection.normalize(
      data,
      subjects.map((s) => s.id)
    )
    if (!this.selection.isComplete(selection)) {
      session.flash('error', i18n.t('messages.setup.errors.incomplete'))
      return response.redirect('/')
    }

    const player = await findOrCreatePlayer(ctx)
    const lesson = await this.flow.create(player, selection)
    if (!lesson) {
      session.flash('error', i18n.t('messages.setup.errors.noMatch'))
      return response.redirect(setupUrl(selection))
    }
    return response.redirect(`/lessons/${lesson.id}`)
  }

  /**
   * POST /custom (signed in): `saved=1` is the card's one-tap "Start" with
   * the last selection; otherwise the Custom panel's form.
   */
  async custom(ctx: HttpContext) {
    const { request, response, session, i18n, player } = ctx
    const [subjects, choices] = await Promise.all([
      this.selection.visibleSubjects(),
      this.selection.techniqueChoices(),
    ])
    const visibleIds = subjects.map((s) => s.id)
    const selection = request.input('saved')
      ? this.selection.startingPoint(player!.preferences, visibleIds, choices)
      : this.selection.normalize(
          await request.validateUsing(customRoundValidator),
          visibleIds,
          choices
        )

    const missing = this.selection.missing(selection)
    if (missing) {
      session.flash('error', i18n.t(`messages.custom.errors.${missing}`))
      return response.redirect(setupUrl(selection))
    }
    const lesson = await this.flow.create(player!, selection)
    if (!lesson) {
      session.flash('error', i18n.t('messages.setup.errors.noMatch'))
      return response.redirect(setupUrl(selection))
    }
    return response.redirect(`/lessons/${lesson.id}`)
  }

  /**
   * `?step=n` shows a diagram card at step n: the diagram's buttons are links
   * to it when JavaScript is off.
   */
  async show(ctx: HttpContext) {
    const lesson = await this.find(ctx)
    const play = await this.flow.state(lesson, Number(ctx.request.input('step', 0)))
    if (!play) return ctx.response.redirect(`/lessons/${lesson.id}/summary`)
    return ctx.view.render('pages/lesson', { play })
  }

  /**
   * `option` for a question; a slots card posts `place[<slot id>]=<chip id>`
   * instead, from its selects (or the chips the script placed in them).
   */
  async answer(ctx: HttpContext) {
    const lesson = await this.find(ctx)
    const place = ctx.request.input('place')
    await this.flow.answer(
      lesson,
      inputString(ctx, 'step'),
      inputString(ctx, 'option'),
      place && typeof place === 'object' && !Array.isArray(place) ? place : null
    )
    return this.respond(ctx, lesson)
  }

  async giveUp(ctx: HttpContext) {
    const lesson = await this.find(ctx)
    await this.flow.giveUp(lesson, inputString(ctx, 'step'))
    return this.respond(ctx, lesson)
  }

  async skip(ctx: HttpContext) {
    const lesson = await this.find(ctx)
    await this.flow.skip(lesson)
    return this.respond(ctx, lesson)
  }

  async continue(ctx: HttpContext) {
    const lesson = await this.find(ctx)
    await this.flow.continue(lesson, ctx.request.input('step') ?? null)
    return this.respond(ctx, lesson)
  }

  /** A lesson card's "Back". */
  async back(ctx: HttpContext) {
    const lesson = await this.find(ctx)
    await this.flow.back(lesson, inputString(ctx, 'step'))
    return this.respond(ctx, lesson)
  }

  /**
   * "Next lesson" on the summary: same selection, fresh problems.
   */
  async next(ctx: HttpContext) {
    const lesson = await this.find(ctx)
    if (lesson.isUnit) return ctx.response.redirect(`/lessons/${lesson.id}/summary`)
    const next = await this.flow.create(ctx.player!, lesson.selection)
    if (!next) {
      ctx.session.flash('error', ctx.i18n.t('messages.setup.errors.noMatchAnymore'))
      return ctx.response.redirect(setupUrl(lesson.selection))
    }
    return ctx.response.redirect(`/lessons/${next.id}`)
  }

  async summary(ctx: HttpContext) {
    const lesson = await this.find(ctx)
    if (!lesson.isDone) return ctx.response.redirect(`/lessons/${lesson.id}`)
    if (lesson.isUnit) {
      const summary = await this.flow.unitSummary(lesson)
      const unit = await this.units.playableUnit(summary.unit.id)
      const next = unit ? await this.units.nextUnit(unit) : null
      return ctx.view.render('pages/unit_summary', {
        summary,
        next: next ? { id: next.id, name: await this.unitName(next) } : null,
        canRepeat: unit !== null,
      })
    }
    return ctx.view.render('pages/lesson_summary', {
      summary: await this.flow.summary(lesson),
      changeUrl: setupUrl(lesson.selection),
    })
  }

  /**
   * "Report a problem": resolves the step (or summary entry) to a problem and
   * layer, then sends the player to a pre-filled GitHub issue.
   */
  async report(ctx: HttpContext) {
    const lesson = await this.find(ctx)
    const target = await this.flow.reportTarget(lesson, ctx.request.qs())
    if (!target) return ctx.response.redirect(`/lessons/${lesson.id}`)
    return ctx.response.redirect(problemReportUrl(target))
  }

  protected async unitName(unit: Unit) {
    return this.units.unitName(unit, await this.catalog.taxonomy())
  }

  /**
   * Only the player who owns a lesson can see it; anyone else gets a 404.
   */
  protected find({ params, player }: HttpContext) {
    return Lesson.query()
      .where('id', params.id)
      .where('player_id', player?.id ?? '')
      .firstOrFail()
  }

  protected async respond(ctx: HttpContext, lesson: Lesson) {
    const url = lesson.isDone ? `/lessons/${lesson.id}/summary` : `/lessons/${lesson.id}`
    if (ctx.request.header('hx-request') !== 'true') return ctx.response.redirect(url)

    if (lesson.isDone) {
      ctx.response.header('HX-Redirect', url)
      return ''
    }
    return ctx.view.render('partials/play', { play: await this.flow.state(lesson) })
  }
}

function inputString({ request }: HttpContext, key: string) {
  const value = request.input(key)
  return typeof value === 'string' ? value : ''
}

/**
 * The setup page pre-filled with a selection.
 */
/**
 * The setup page (or, signed in, the open Custom panel) with this selection.
 */
function setupUrl(selection: Selection) {
  return `/?${selectionQuery(selection)}`
}
