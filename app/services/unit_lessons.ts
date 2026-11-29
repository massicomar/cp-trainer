import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import { playableStatuses } from '#config/content'
import Course, { type CourseSection } from '#models/course'
import Lesson from '#models/lesson'
import type Player from '#models/player'
import Problem from '#models/problem'
import Unit from '#models/unit'
import Catalog, { type Taxonomy } from '#services/catalog'
import type { LessonItem } from '#types/drills'
import type { SubjectInfo } from '#types/play'

/**
 * Where a player stands on a lesson (plan §12.5). Derived from lessons, not
 * stored: L4 adds the review states.
 *
 * - new: never started (sin visitar);
 * - started: a lesson of it is open (en curso);
 * - learned: a lesson of it was finished (aprendida).
 */
export type UnitState = 'new' | 'started' | 'learned'

/** The cards a lesson's question count covers: the ones you answer. */
const CHECK_TYPES = new Set(['question', 'slots', 'drill'])

export interface UnitEntry {
  unit: Unit
  /** Its techniques' names, which stay English (D-115). */
  name: string
  state: UnitState
  /** The open lesson, if any: "Continue" resumes it. */
  openLessonId: number | null
  /** Question and drill cards. */
  questionCount: number
  /** Apply problems that are playable now. */
  problemCount: number
}

export interface LineSection {
  id: string
  name: string
  nameEs: string | null
  units: UnitEntry[]
}

export interface Line {
  subject: SubjectInfo
  sections: LineSection[]
  learned: number
  total: number
}

/**
 * Lecciones: the lines (one per course), their lessons, and starting one.
 * Only playable units show: `ready`, plus `draft` with CONTENT_INCLUDE_DRAFTS
 * (D-117), the same switch draft problems follow.
 */
@inject()
export default class UnitLessons {
  constructor(protected catalog: Catalog) {}

  /**
   * Every line with at least one playable lesson, in taxonomy order.
   */
  async lines(playerId: string | null): Promise<Line[]> {
    const [taxonomy, courses, units] = await Promise.all([
      this.catalog.taxonomy(),
      Course.query().where('deprecated', false),
      this.playableUnits(),
    ])
    const states = await this.states(playerId)
    const problems = await this.playableProblemIds(units)

    return taxonomy.subjects
      .map((subject) => {
        const course = courses.find((c) => c.subjectId === subject.id)
        return course ? this.line(course, subject, units, states, problems, taxonomy) : null
      })
      .filter((line): line is Line => line !== null && line.total > 0)
  }

  async lineOf(subjectId: string, playerId: string | null): Promise<Line | null> {
    const lines = await this.lines(playerId)
    return lines.find((line) => line.subject.id === subjectId) ?? null
  }

  /** A unit the player may start now, or null. */
  async playableUnit(id: string): Promise<Unit | null> {
    return Unit.query()
      .where('id', id)
      .where('deprecated', false)
      .whereIn('status', playableStatuses())
      .first()
  }

  /**
   * "Start" on a station: the open lesson of that unit if there is one,
   * otherwise a new one.
   */
  async start(player: Player, unit: Unit): Promise<Lesson> {
    const open = await Lesson.query()
      .where('player_id', player.id)
      .where('mode', 'unit')
      .where('unit_id', unit.id)
      .where('status', 'active')
      .orderBy('id', 'desc')
      .first()
    return open ?? this.create(player, unit)
  }

  /**
   * A new lesson of the unit: one item per card, in order, except the apply
   * card, which becomes one problem item per playable problem. Apply's
   * technique question offers the techniques learned on the line plus the
   * unit's own (plan §12.5), fixed when the lesson starts.
   */
  async create(player: Player, unit: Unit): Promise<Lesson> {
    const learned = await this.learnedTechniques(player.id, unit.subjectId)
    const techniques = [...new Set([...learned, ...unit.techniqueIds])]
    const playable = await this.playableProblemIds([unit])

    const items: LessonItem[] = []
    for (const card of unit.cards) {
      if (card.type !== 'apply') {
        items.push({ type: 'card', key: card.key })
        continue
      }
      for (const id of card.problems) {
        if (playable.has(id)) items.push({ type: 'problem', id, techniques })
      }
    }

    return Lesson.create({
      playerId: player.id,
      mode: 'unit',
      unitId: unit.id,
      subjectIds: [unit.subjectId],
      tiers: [],
      includeCommunity: true,
      includeDrills: false,
      techniqueIds: null,
      drillKinds: null,
      drillsOnly: false,
      problemIds: items.flatMap((item) => (item.type === 'problem' ? [item.id] : [])),
      items,
      cursorItem: 0,
      cursorLayer: 0,
      layerStartedAt: DateTime.now(),
      status: 'active',
    })
  }

  /**
   * The techniques of the line's lessons the player has finished.
   */
  async learnedTechniques(playerId: string, subjectId: string): Promise<string[]> {
    const ids = [...(await this.learnedUnitIds(playerId))]
    if (!ids.length) return []
    const units = await Unit.query()
      .whereIn('id', ids)
      .where('subject_id', subjectId)
      .select('technique_ids')
    return [...new Set(units.flatMap((unit) => unit.techniqueIds))]
  }

  async learnedUnitIds(playerId: string): Promise<Set<string>> {
    const rows = await Lesson.query()
      .where('player_id', playerId)
      .where('mode', 'unit')
      .where('status', 'done')
      .distinct('unit_id')
    return new Set(rows.map((row) => row.unitId).filter((id): id is string => id !== null))
  }

  unitName(unit: Unit, taxonomy: Taxonomy): string {
    return unit.techniqueIds.map((id) => taxonomy.techniqueById.get(id)?.name ?? id).join(' · ')
  }

  /**
   * The next lesson on the line after this one, in the course's order.
   */
  async nextUnit(unit: Unit): Promise<Unit | null> {
    const units = await this.playableUnits(unit.subjectId)
    const index = units.findIndex((u) => u.id === unit.id)
    return index >= 0 ? (units[index + 1] ?? null) : null
  }

  protected playableUnits(subjectId?: string) {
    const query = Unit.query()
      .where('deprecated', false)
      .whereIn('status', playableStatuses())
      .orderBy('subject_id')
      .orderBy('position')
    if (subjectId) query.where('subject_id', subjectId)
    return query
  }

  protected async playableProblemIds(units: Unit[]): Promise<Set<string>> {
    const ids = units.flatMap((unit) =>
      unit.cards.flatMap((card) => (card.type === 'apply' ? card.problems : []))
    )
    if (!ids.length) return new Set()
    const rows = await Problem.query()
      .whereIn('id', ids)
      .where('deprecated', false)
      .whereIn('status', playableStatuses())
      .select('id')
    return new Set(rows.map((row) => row.id))
  }

  protected async states(playerId: string | null) {
    const states = new Map<string, { state: UnitState; openLessonId: number | null }>()
    if (!playerId) return states
    const lessons = await Lesson.query()
      .where('player_id', playerId)
      .where('mode', 'unit')
      .select('id', 'unit_id', 'status')
      .orderBy('id')
    for (const lesson of lessons) {
      if (!lesson.unitId) continue
      const entry = states.get(lesson.unitId) ?? { state: 'new' as UnitState, openLessonId: null }
      if (lesson.status === 'done') entry.state = 'learned'
      else {
        entry.openLessonId = lesson.id
        if (entry.state !== 'learned') entry.state = 'started'
      }
      states.set(lesson.unitId, entry)
    }
    return states
  }

  protected line(
    course: Course,
    subject: SubjectInfo,
    units: Unit[],
    states: Map<string, { state: UnitState; openLessonId: number | null }>,
    problems: Set<string>,
    taxonomy: Taxonomy
  ): Line {
    const byId = new Map(units.map((unit) => [unit.id, unit]))
    const sections = course.sections
      .map((section: CourseSection) => ({
        id: section.id,
        name: section.name,
        nameEs: section.nameEs,
        units: section.unitIds
          .map((id) => byId.get(id))
          .filter((unit): unit is Unit => unit !== undefined)
          .map((unit) => {
            const state = states.get(unit.id)
            return {
              unit,
              name: this.unitName(unit, taxonomy),
              state: state?.state ?? 'new',
              openLessonId: state?.openLessonId ?? null,
              questionCount: unit.cards.filter((c) => CHECK_TYPES.has(c.type)).length,
              problemCount: unit.cards
                .flatMap((c) => (c.type === 'apply' ? c.problems : []))
                .filter((id) => problems.has(id)).length,
            }
          }),
      }))
      .filter((section) => section.units.length)
    const all = sections.flatMap((section) => section.units)
    return {
      subject,
      sections,
      learned: all.filter((entry) => entry.state === 'learned').length,
      total: all.length,
    }
  }
}
