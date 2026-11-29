import { CourseSchema } from '#database/schema'
import { booleanColumn, jsonColumn } from '#database/column_types'
import { column } from '@adonisjs/lucid/orm'

export interface CourseSection {
  id: string
  name: string
  nameEs: string | null
  unitIds: string[]
}

/**
 * One line of Lecciones (courses/<subject>.json): its sections (básico,
 * intermedio, avanzado) and their lessons in suggested order. Nothing is
 * locked by the order.
 */
export default class Course extends CourseSchema {
  static selfAssignPrimaryKey = true

  @column(jsonColumn)
  declare sections: CourseSection[]

  @column(booleanColumn)
  declare deprecated: boolean
}
