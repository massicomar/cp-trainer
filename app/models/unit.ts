import { UnitSchema } from '#database/schema'
import { booleanColumn, jsonColumn } from '#database/column_types'
import type { ProblemStatus, UnitCard } from '#types/content'
import { column } from '@adonisjs/lucid/orm'

/**
 * One lesson of Lecciones (units/<subject>/<name>.json), with its cards as
 * written. `position` orders the line: sections first, then the course's
 * order within each.
 */
export default class Unit extends UnitSchema {
  static selfAssignPrimaryKey = true

  declare status: ProblemStatus

  @column(jsonColumn)
  declare techniqueIds: string[]

  @column(jsonColumn)
  declare cards: UnitCard[]

  @column(booleanColumn)
  declare deprecated: boolean

  card(key: string): UnitCard | null {
    return this.cards.find((card) => card.key === key) ?? null
  }
}
