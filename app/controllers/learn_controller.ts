import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import UnitLessons from '#services/unit_lessons'

/**
 * Lecciones (plan §12.5), signed in only. L3 has a plain list per line; the
 * map (/aprender) comes with L4.
 */
@inject()
export default class LearnController {
  constructor(protected units: UnitLessons) {}

  /**
   * GET /aprender/:subject: the line's lessons in order, by section, with
   * where the player stands on each.
   */
  async line({ params, view, player, response }: HttpContext) {
    const course = await this.units.lineOf(String(params.subject), player!.id)
    if (!course) return response.notFound()
    return view.render('pages/line', { course })
  }

  /**
   * POST /aprender/:unit/empezar: the open lesson of that unit, or a new one.
   */
  async start({ params, response, player }: HttpContext) {
    const unit = await this.units.playableUnit(String(params.unit))
    if (!unit) return response.notFound()
    const lesson = await this.units.start(player!, unit)
    return response.redirect(`/lessons/${lesson.id}`)
  }
}
