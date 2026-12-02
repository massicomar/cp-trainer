import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import Attempt from '#models/attempt'
import CardAttempt from '#models/card_attempt'
import DrillAttempt from '#models/drill_attempt'
import Lesson from '#models/lesson'
import type Player from '#models/player'
import type Problem from '#models/problem'
import Unit from '#models/unit'
import AnswerGrader from '#services/answer_grader'
import {
  gradeSlots,
  questionFromCard,
  questionFromDrill,
  slotsFeedback,
  slotsFromCard,
  type CardQuestion,
  type SlotsCheck,
  type SlotsFeedback,
} from '#services/card_questions'
import Catalog, { type ProblemBundle, type Taxonomy } from '#services/catalog'
import { diagramFor, type Diagram } from '#services/diagram_steps'
import DrillBuilder, { type Drill } from '#services/drill_builder'
import DrillCatalog from '#services/drill_catalog'
import DrillPlanner, { planDrillsOnly, planItems } from '#services/drill_planner'
import LessonPlanner from '#services/lesson_planner'
import type { ReportTarget } from '#services/problem_reports'
import QuestionBuilder, { type Question } from '#services/question_builder'
import type { UnitCard } from '#types/content'
import { DRILL_KINDS, type LessonItem } from '#types/drills'
import type { Outcome, Selection } from '#types/play'

/**
 * What the lesson page shows right now, problem or drill: a question, or
 * (once `attempt` is set) the feedback for it.
 */
interface PlayBase {
  lesson: Lesson
  /**
   * Identifies the current question in forms ("<item index>.<step index>").
   * Opaque on purpose: layer ids contain the problem id, which would let a
   * player look the original up from the page source.
   */
  stepToken: string
  /**
   * One entry per item of the lesson, drills marked. Finished problems carry
   * their intended subject (the route colors them by line); others don't, so
   * the page never shows a subject before it's been asked.
   */
  progress: { state: 'done' | 'current' | 'todo'; drill: boolean; subjectId: string | null }[]
  problemCount: number
  subjectNames: string[]
  isLastItem: boolean
  /** What the button after the feedback says. */
  next: 'continue' | 'nextProblem' | 'seeResults' | 'finish'
  /** A lesson of Lecciones: which one. Null in a round. */
  unit: UnitInfo | null
}

export interface UnitInfo {
  id: string
  subjectId: string
  /** Its techniques' names (they stay English, D-115). */
  name: string
}

export interface ProblemPlay extends PlayBase {
  type: 'problem'
  problem: Problem
  problemNumber: number
  stepNumber: number
  stepCount: number
  question: Question
  /** Set once the current layer is answered: the page shows feedback. */
  attempt: Attempt | null
  feedback: Feedback | null
  /** The problem's last layer: its feedback also reveals the title, link and traps. */
  isLastStep: boolean
}

export interface DrillPlay extends PlayBase {
  type: 'drill'
  drill: Drill
  attempt: DrillAttempt | null
  feedback: DrillFeedback | null
}

/**
 * A lesson card: something to read (idea, diagram, signals, recap) or a
 * check (question, slots, drill) with its feedback once answered.
 */
export interface CardPlay extends PlayBase {
  type: 'card'
  card: Exclude<UnitCard, { type: 'apply' }>
  /** A question that came back because it was missed. */
  review: boolean
  /** The first of those: the page says why they're back. */
  firstReview: boolean
  /** Question and drill cards. */
  question: CardQuestion | null
  /** A slots card (D-128). */
  slots: SlotsCheck | null
  attempt: CardAttempt | null
  feedback: CardFeedback | null
  slotsFeedback: SlotsFeedback | null
  diagram: Diagram | null
  /** The diagram step shown first (?step= without JavaScript). */
  diagramStep: number
  /** The previous item is a card too, so "Back" can return to it. */
  canGoBack: boolean
}

export interface CardFeedback {
  outcome: Outcome
  options: { option: CardQuestion['options'][number]; mark: Mark; picked: boolean }[]
  picked: CardQuestion['options'][number] | null
}

export type PlayState = ProblemPlay | DrillPlay | CardPlay

export type Mark = 'right' | 'overkill' | 'picked-wrong' | 'none'

/**
 * The answered question, ready to display: which options to color and what
 * to say.
 */
export interface Feedback {
  outcome: Outcome
  options: {
    id: string
    text: string
    textEs: string | null
    /** right: correct answer · overkill: works but heavier · picked-wrong: the player's wrong pick */
    mark: Mark
    picked: boolean
  }[]
  /** The authored note on the picked option, if any. */
  pickedWhy: string | null
  pickedWhyEs: string | null
  expectedText: string
  expectedTextEs: string | null
  explanation: string | null
  explanationEs: string | null
}

export interface DrillFeedback {
  outcome: Outcome
  options: { id: string; text: string; textKey?: string; mark: Mark; picked: boolean }[]
}

export interface LayerScore {
  kind: string
  label: string
  right: number
  total: number
}

export interface LessonSummary {
  lesson: Lesson
  /** Problem layers first, then one line per drill kind. */
  scores: LayerScore[]
  problems: {
    problem: Problem
    /** The intended subject, for the line badge. */
    subjectId: string | null
    results: { kind: string; label: string; outcome: Outcome }[]
  }[]
}

interface ProblemPosition {
  type: 'problem'
  lesson: Lesson
  itemIndex: number
  taxonomy: Taxonomy
  bundle: ProblemBundle
  steps: ProblemBundle['layers']
  step: ProblemBundle['layers'][number]
  attempts: Attempt[]
  /** A lesson's apply step: the technique options it offers. */
  techniques: string[] | null
}

interface CardPosition {
  type: 'card'
  lesson: Lesson
  itemIndex: number
  unit: Unit
  card: Exclude<UnitCard, { type: 'apply' }>
  review: boolean
  /** Question and drill cards; null for the ones you read. */
  question: CardQuestion | null
  slots: SlotsCheck | null
  attempt: CardAttempt | null
}

/**
 * The end of a lesson of Lecciones (plan §12.5).
 */
export interface UnitSummary {
  lesson: Lesson
  unit: UnitInfo
  /** Question, slots and drill cards right the first time they were asked. */
  firstTry: { right: number; total: number }
  /** Questions that came back at the end (each counted once). */
  reviewed: number
  problems: LessonSummary['problems']
}

interface DrillPosition {
  type: 'drill'
  lesson: Lesson
  itemIndex: number
  drill: Drill
  attempt: DrillAttempt | null
}

type Position = ProblemPosition | DrillPosition | CardPosition

const KIND_LABELS: Record<string, string> = {
  'subject': 'Subject',
  'technique': 'Technique',
  'dp-state': 'DP state',
  'dp-transition': 'DP transition',
  'bs-check': 'Binary search check',
  'bs-bounds': 'Search bounds (lo / hi)',
  'node-stores': 'Node contents',
  'lazy-tag': 'Lazy tag',
  'complexity': 'Complexity',
  'observation': 'Observation',
  'trap': 'Trap',
  'max-big-o': 'Largest complexity for a bound',
  'algorithm-big-o': 'Complexity of an algorithm',
  'max-n': 'Largest n for a complexity',
  'fits': 'Fits or not',
}

/**
 * The lesson state machine. The cursor (item index, layer index) is stored
 * on the lesson row; whether the current question was answered is derived
 * from its attempt. Requests that don't match the current state (a stale
 * tab, a double click) are ignored, so the caller can always just re-render.
 */
@inject()
export default class LessonFlow {
  constructor(
    protected catalog: Catalog,
    protected builder: QuestionBuilder,
    protected grader: AnswerGrader,
    protected planner: LessonPlanner,
    protected drillCatalog: DrillCatalog,
    protected drillPlanner: DrillPlanner,
    protected drillBuilder: DrillBuilder
  ) {}

  /**
   * Null when nothing matches the selection. A Custom round of short
   * questions only has no problems, just drills.
   */
  async create(player: Player, selection: Selection): Promise<Lesson | null> {
    const drillsOnly = Boolean(selection.includeDrills && selection.drillsOnly)
    const kinds = selection.drillKinds ?? null

    let problemIds: string[] = []
    let items: LessonItem[]
    if (drillsOnly) {
      const available = await this.drillPlanner.availability(selection.subjects)
      items = planDrillsOnly(available, Math.random, kinds)
      if (!items.length) return null
    } else {
      problemIds = await this.planner.plan(player.id, selection)
      if (!problemIds.length) return null
      items = selection.includeDrills
        ? planItems(
            problemIds,
            await this.drillPlanner.availability(selection.subjects),
            Math.random,
            kinds
          )
        : problemIds.map((id) => ({ type: 'problem', id }))
    }

    player.preferences = selection
    await player.save()

    return Lesson.create({
      playerId: player.id,
      mode: 'practice',
      unitId: null,
      subjectIds: selection.subjects,
      tiers: selection.tiers,
      includeCommunity: selection.includeCommunity,
      includeDrills: selection.includeDrills,
      techniqueIds: selection.techniques ?? null,
      drillKinds: kinds,
      drillsOnly,
      problemIds,
      items,
      cursorItem: 0,
      cursorLayer: 0,
      layerStartedAt: DateTime.now(),
      status: 'active',
    })
  }

  /**
   * Null once the lesson is done.
   */
  /**
   * `diagramStep`: which step of a diagram card to show first (the page's
   * links work without JavaScript).
   */
  async state(lesson: Lesson, diagramStep = 0): Promise<PlayState | null> {
    const position = await this.position(lesson)
    if (!position) return null

    const taxonomy = position.type === 'problem' ? position.taxonomy : await this.catalog.taxonomy()
    const unit = lesson.isUnit ? await this.unitInfo(lesson, taxonomy) : null
    const cursor = lesson.cursorItem
    const isLastItem = cursor === lesson.items.length - 1
    const nextIsProblem = lesson.items[cursor + 1]?.type === 'problem'
    const played = lesson.items
      .slice(0, cursor)
      .flatMap((item) => (item.type === 'problem' ? [item.id] : []))
    const subjects = await this.catalog.intendedSubjects(played)
    // A lesson stays on its line: every finished stop takes its color.
    const doneColor = (item: LessonItem) =>
      unit ? unit.subjectId : item.type === 'problem' ? (subjects.get(item.id) ?? null) : null
    const base = {
      lesson,
      unit,
      stepToken: stepToken(position),
      progress: lesson.items.map((item, i) => ({
        state:
          i < cursor ? ('done' as const) : i === cursor ? ('current' as const) : ('todo' as const),
        drill: item.type === 'drill',
        subjectId: i < cursor ? doneColor(item) : null,
      })),
      problemCount: lesson.problemIds.length,
      subjectNames: lesson.subjectIds.map((id) => taxonomy.subjectById.get(id)?.name ?? id),
      isLastItem,
    }
    const after = isLastItem
      ? unit
        ? 'finish'
        : 'seeResults'
      : nextIsProblem
        ? 'nextProblem'
        : 'continue'

    if (position.type === 'card') {
      const { card, question, slots, attempt, review, itemIndex } = position
      const diagram = card.type === 'diagram' ? diagramFor(card) : null
      const previous = lesson.items[itemIndex - 1]
      return {
        ...base,
        type: 'card',
        next: after,
        card,
        review,
        firstReview: review && !(previous?.type === 'card' && previous.review),
        question,
        slots,
        attempt,
        feedback: question && attempt ? cardFeedbackFor(question, attempt) : null,
        slotsFeedback:
          slots && attempt ? slotsFeedback(slots, attempt.outcome, attempt.chosen) : null,
        diagram,
        diagramStep: diagram
          ? Math.min(Math.max(0, Math.trunc(diagramStep) || 0), diagram.steps.length - 1)
          : 0,
        canGoBack: previous?.type === 'card',
      }
    }

    if (position.type === 'drill') {
      return {
        ...base,
        type: 'drill',
        next: after,
        drill: position.drill,
        attempt: position.attempt,
        feedback: position.attempt ? drillFeedbackFor(position.drill, position.attempt) : null,
      }
    }

    const { bundle, steps, step, attempts } = position
    const stepIndex = steps.indexOf(step)
    const question = this.question(position)
    const attempt = attempts.find((a) => a.layerId === step.id) ?? null
    const isLastStep = stepIndex === steps.length - 1
    return {
      ...base,
      type: 'problem',
      next: isLastStep ? after : 'continue',
      problem: bundle.problem,
      problemNumber: lesson.items.slice(0, cursor + 1).filter((i) => i.type === 'problem').length,
      stepNumber: stepIndex + 1,
      stepCount: steps.length,
      question,
      attempt,
      feedback: attempt ? feedbackFor(question, attempt) : null,
      isLastStep,
    }
  }

  /**
   * `chosen` is the picked option; a slots card sends `placement` instead
   * (slot id → chip id) and is only graded once every slot is filled.
   */
  async answer(
    lesson: Lesson,
    step: string,
    chosen: string,
    placement: Record<string, unknown> | null = null
  ) {
    const position = await this.openPosition(lesson, step)
    if (!position) return
    if (position.type === 'card' && position.slots) {
      const graded = gradeSlots(position.slots, placement)
      if (graded) await this.recordCard(position, graded.outcome, graded.chosen)
      return
    }
    if (position.type === 'card') {
      const option = position.question?.options.find((o) => o.id === chosen)
      if (!option) return
      await this.recordCard(position, option.role === 'correct' ? 'correct' : 'wrong', chosen)
      return
    }
    if (position.type === 'drill') {
      const option = position.drill.options.find((o) => o.id === chosen)
      if (!option) return
      await this.recordDrill(position, option.role === 'correct' ? 'correct' : 'wrong', chosen)
      return
    }
    const outcome = this.grader.grade(this.question(position), chosen)
    if (!outcome) return
    await this.record(position, outcome, chosen)
  }

  async giveUp(lesson: Lesson, step: string) {
    const position = await this.openPosition(lesson, step)
    if (!position) return
    if (position.type === 'card') await this.recordCard(position, 'gave_up', null)
    else if (position.type === 'drill') await this.recordDrill(position, 'gave_up', null)
    else await this.record(position, 'gave_up', null)
  }

  /**
   * Records `skipped` for every question of the current item not answered
   * yet, then moves to the next item without revealing anything.
   */
  async skip(lesson: Lesson) {
    const position = await this.position(lesson)
    // A lesson's cards aren't skipped: questions come back until they're right.
    if (!position || position.type === 'card') return
    if (position.type === 'drill') {
      if (!position.attempt) await this.recordDrill(position, 'skipped', null, false)
    } else {
      const answered = new Set(position.attempts.map((a) => a.layerId))
      for (const step of position.steps) {
        if (!answered.has(step.id)) await this.record({ ...position, step }, 'skipped', null, false)
      }
    }
    await this.advance(lesson, true)
  }

  /**
   * After feedback: next layer, next item, or the end of the lesson. A card
   * you read has no answer to check, so its form carries the step token, and
   * a repeated click can't skip the next card.
   */
  async continue(lesson: Lesson, step: string | null = null) {
    const position = await this.position(lesson)
    if (!position) return
    if (position.type === 'card') {
      if (step !== stepToken(position)) return
      if (asks(position) && !position.attempt) return
      await this.advance(lesson, true)
      return
    }
    if (position.type === 'drill') {
      if (position.attempt) await this.advance(lesson, true)
      return
    }
    const answered = position.attempts.some((a) => a.layerId === position.step.id)
    if (!answered) return
    const isLast = position.steps.indexOf(position.step) === position.steps.length - 1
    await this.advance(lesson, isLast)
  }

  /**
   * "Back" on a lesson card: the previous card, as it was left (an answered
   * question shows its feedback). Not into an apply problem.
   */
  async back(lesson: Lesson, step: string) {
    const position = await this.position(lesson)
    if (position?.type !== 'card' || stepToken(position) !== step) return
    if (lesson.items[position.itemIndex - 1]?.type !== 'card') return
    lesson.cursorItem -= 1
    lesson.cursorLayer = 0
    lesson.layerStartedAt = DateTime.now()
    await lesson.save()
  }

  async unitSummary(lesson: Lesson): Promise<UnitSummary> {
    const [taxonomy, attempts, rounds] = await Promise.all([
      this.catalog.taxonomy(),
      CardAttempt.query().where('lesson_id', lesson.id),
      this.summary(lesson),
    ])
    const firstAsked = attempts.filter((a) => {
      const item = lesson.items[a.itemIndex]
      return item?.type === 'card' && !item.review
    })
    return {
      lesson,
      unit: (await this.unitInfo(lesson, taxonomy))!,
      firstTry: {
        right: firstAsked.filter((a) => a.outcome === 'correct').length,
        total: firstAsked.length,
      },
      reviewed: new Set(
        lesson.items.flatMap((item) => (item.type === 'card' && item.review ? [item.key] : []))
      ).size,
      problems: rounds.problems,
    }
  }

  async summary(lesson: Lesson): Promise<LessonSummary> {
    const [bundles, attempts, drillAttempts] = await Promise.all([
      this.catalog.bundles(lesson.problemIds),
      Attempt.query().where('lesson_id', lesson.id).preload('layer'),
      DrillAttempt.query().where('lesson_id', lesson.id).orderBy('item_index'),
    ])

    const scores = new Map<string, LayerScore>()
    const count = (kind: string, outcome: Outcome) => {
      const score = scores.get(kind) ?? { kind, label: labelFor(kind), right: 0, total: 0 }
      if (outcome !== 'skipped') {
        score.total++
        if (AnswerGrader.countsAsRight(outcome)) score.right++
      }
      scores.set(kind, score)
    }
    for (const attempt of attempts) count(attempt.layer.kind, attempt.outcome)
    for (const attempt of drillAttempts) count(attempt.kind, attempt.outcome)

    const kindOrder = Object.keys(KIND_LABELS)
    const drillKinds: readonly string[] = DRILL_KINDS
    // Known layer kinds, then custom ones, then the drills.
    const rank = (kind: string) =>
      drillKinds.includes(kind)
        ? 200 + drillKinds.indexOf(kind)
        : kindOrder.includes(kind)
          ? kindOrder.indexOf(kind)
          : 99

    return {
      lesson,
      scores: [...scores.values()].sort((a, b) => rank(a.kind) - rank(b.kind)),
      problems: lesson.problemIds
        .map((id) => bundles.get(id))
        .filter((bundle) => bundle !== undefined)
        .map((bundle) => ({
          problem: bundle.problem,
          subjectId:
            bundle.answers.find((a) => a.kind === 'subject' && a.role === 'intended')?.id ?? null,
          results: attempts
            .filter((a) => a.problemId === bundle.problem.id)
            .sort((a, b) => a.layer.position - b.layer.position)
            .map((a) => ({
              kind: a.layer.kind,
              label: labelFor(a.layer.kind),
              outcome: a.outcome,
            })),
        })),
    }
  }

  /**
   * What a "Report a problem" link points at: `step` ("<item>.<step>", from
   * the lesson page) or `problem` (an index into the lesson's problems, from
   * the summary). Only items the player has reached, so the redirect can't be
   * used to peek at the ids of problems still to come.
   */
  async reportTarget(
    lesson: Lesson,
    input: { step?: unknown; problem?: unknown }
  ): Promise<ReportTarget | null> {
    const reached = (itemIndex: number) =>
      itemIndex >= 0 && (lesson.isDone || itemIndex <= lesson.cursorItem)

    if (typeof input.step !== 'string') {
      const problemIndex = Number(input.problem)
      const problemId = Number.isInteger(problemIndex) ? lesson.problemIds[problemIndex] : undefined
      if (!problemId) return null
      const itemIndex = lesson.items.findIndex((i) => i.type === 'problem' && i.id === problemId)
      return reached(itemIndex) ? { type: 'problem', problemId, layer: null } : null
    }

    const [itemIndex, stepIndex] = input.step.split('.').map(Number)
    const item = Number.isInteger(itemIndex) ? lesson.items[itemIndex] : undefined
    if (!item || !reached(itemIndex)) return null

    if (item.type === 'card') {
      const unit = lesson.unitId ? await Unit.find(lesson.unitId) : null
      if (!unit) return null
      return { type: 'card', unitId: unit.id, cardKey: item.key }
    }

    if (item.type === 'drill') {
      const drill = await this.drill(lesson, itemIndex)
      if (!drill) return null
      return {
        type: 'drill',
        kind: drill.kind,
        source: drill.drillItemId
          ? `drills/${drill.drillItemId.replace(':', '.json → ')}`
          : 'drills/big-o.json',
        params: drill.params,
      }
    }

    const problemId = item.id
    if (!Number.isInteger(stepIndex)) return { type: 'problem', problemId, layer: null }
    const [taxonomy, bundle] = await Promise.all([
      this.catalog.taxonomy(),
      this.catalog.bundle(problemId),
    ])
    const layer = this.builder.steps(bundle, lesson.subjectIds, taxonomy, item.techniques ?? null)[
      stepIndex
    ]
    return {
      type: 'problem',
      problemId,
      layer: layer ? layer.id.slice(problemId.length + 1) : null,
    }
  }

  protected question({
    lesson,
    bundle,
    taxonomy,
    step,
    attempts,
    techniques,
  }: ProblemPosition): Question {
    const subjectAttempt = attempts.find((a) => a.layerId === `${bundle.problem.id}:subject`)
    return this.builder.build(step, {
      bundle,
      taxonomy,
      sessionSubjects: lesson.subjectIds,
      seed: `${lesson.id}:${step.id}`,
      subjectAnswer: subjectAttempt?.chosen ?? null,
      techniques,
    })
  }

  protected async unitInfo(lesson: Lesson, taxonomy: Taxonomy): Promise<UnitInfo | null> {
    const unit = lesson.unitId ? await Unit.find(lesson.unitId) : null
    if (!unit) return null
    return {
      id: unit.id,
      subjectId: unit.subjectId,
      name: unit.techniqueIds.map((id) => taxonomy.techniqueById.get(id)?.name ?? id).join(' · '),
    }
  }

  /**
   * A question or drill card as asked at this item. Null for a card you
   * read, or a drill whose algorithm left the repo.
   */
  protected async cardQuestion(
    lesson: Lesson,
    itemIndex: number,
    card: UnitCard
  ): Promise<CardQuestion | null> {
    if (card.type === 'question') {
      return questionFromCard(card, `${lesson.id}:card:${itemIndex}`)
    }
    if (card.type !== 'drill') return null
    const algorithm = await this.drillCatalog.algorithm(card.algorithm)
    const drill = algorithm
      ? this.drillBuilder.build('algorithm-big-o', {
          table: null,
          algorithm,
          seed: `${lesson.id}:drill:${itemIndex}`,
        })
      : null
    return drill ? questionFromDrill(drill) : null
  }

  /**
   * The drill at an item, rebuilt from its seed. Null when its content is gone.
   */
  protected async drill(lesson: Lesson, itemIndex: number): Promise<Drill | null> {
    const item = lesson.items[itemIndex]
    if (item?.type !== 'drill') return null
    const [table, algorithm] = await Promise.all([
      item.kind === 'algorithm-big-o' ? null : this.drillCatalog.table(),
      item.algorithmId ? this.drillCatalog.algorithm(item.algorithmId) : null,
    ])
    return this.drillBuilder.build(item.kind, {
      table,
      algorithm,
      seed: `${lesson.id}:drill:${itemIndex}`,
    })
  }

  /**
   * Where the cursor points. Null when the lesson is done. A drill whose
   * content left the repo is passed over.
   */
  protected async position(lesson: Lesson): Promise<Position | null> {
    while (!lesson.isDone) {
      const itemIndex = lesson.cursorItem
      const item = lesson.items[itemIndex]
      if (!item) return null

      if (item.type === 'problem') {
        const [taxonomy, bundle, attempts] = await Promise.all([
          this.catalog.taxonomy(),
          this.catalog.bundle(item.id),
          Attempt.query().where('lesson_id', lesson.id).where('problem_id', item.id),
        ])
        const techniques = item.techniques ?? null
        const steps = this.builder.steps(bundle, lesson.subjectIds, taxonomy, techniques)
        // Content can change mid-lesson; never point past the last layer.
        const step = steps[Math.min(lesson.cursorLayer, steps.length - 1)]
        return {
          type: 'problem',
          lesson,
          itemIndex,
          taxonomy,
          bundle,
          steps,
          step,
          attempts,
          techniques,
        }
      }

      if (item.type === 'card') {
        // A card whose unit or key left the repo is passed over, like a drill.
        const unit = lesson.unitId ? await Unit.find(lesson.unitId) : null
        const card = unit?.card(item.key)
        if (unit && card && card.type !== 'apply') {
          const question = await this.cardQuestion(lesson, itemIndex, card)
          const slots =
            card.type === 'slots' ? slotsFromCard(card, `${lesson.id}:card:${itemIndex}`) : null
          if (question || card.type !== 'drill') {
            const attempt =
              question || slots
                ? await CardAttempt.query()
                    .where('lesson_id', lesson.id)
                    .where('item_index', itemIndex)
                    .first()
                : null
            return {
              type: 'card',
              lesson,
              itemIndex,
              unit,
              card,
              review: Boolean(item.review),
              question,
              slots,
              attempt,
            }
          }
        }
        await this.advance(lesson, true)
        continue
      }

      const drill = await this.drill(lesson, itemIndex)
      if (drill) {
        const attempt = await DrillAttempt.query()
          .where('lesson_id', lesson.id)
          .where('item_index', itemIndex)
          .first()
        return { type: 'drill', lesson, itemIndex, drill, attempt }
      }
      await this.advance(lesson, true)
    }
    return null
  }

  /**
   * The current position, only if `token` names the current question and it
   * hasn't been answered yet.
   */
  protected async openPosition(lesson: Lesson, token: string) {
    const position = await this.position(lesson)
    if (!position || stepToken(position) !== token) return null
    if (position.type === 'card') return asks(position) && !position.attempt ? position : null
    if (position.type === 'drill') return position.attempt ? null : position
    if (position.attempts.some((a) => a.layerId === position.step.id)) return null
    return position
  }

  protected async record(
    { lesson, bundle, step }: ProblemPosition,
    outcome: Outcome,
    chosen: string | null,
    timed = true
  ) {
    try {
      await Attempt.create({
        playerId: lesson.playerId,
        lessonId: lesson.id,
        layerId: step.id,
        problemId: bundle.problem.id,
        chosen,
        outcome,
        msTaken: timed ? msSince(lesson) : null,
      })
    } catch (error) {
      // Unique (lesson_id, layer_id): a concurrent submit already recorded it.
      if (!String((error as Error).message).includes('UNIQUE')) throw error
    }
  }

  protected async recordDrill(
    { lesson, itemIndex, drill }: DrillPosition,
    outcome: Outcome,
    chosen: string | null,
    timed = true
  ) {
    try {
      await DrillAttempt.create({
        playerId: lesson.playerId,
        lessonId: lesson.id,
        itemIndex,
        kind: drill.kind,
        drillItemId: drill.drillItemId,
        params: drill.params,
        answer: drill.expected.id,
        chosen,
        outcome,
        msTaken: timed ? msSince(lesson) : null,
      })
    } catch (error) {
      // Unique (lesson_id, item_index): a concurrent submit already recorded it.
      if (!String((error as Error).message).includes('UNIQUE')) throw error
    }
  }

  /**
   * A question or slots card's answer. A wrong one (or a give-up) comes back at the
   * end of the lesson as a new item, until it's answered right (plan §12.5).
   */
  protected async recordCard(
    { lesson, itemIndex, unit, card }: CardPosition,
    outcome: Outcome,
    chosen: string | null
  ) {
    try {
      await CardAttempt.create({
        playerId: lesson.playerId,
        lessonId: lesson.id,
        itemIndex,
        unitId: unit.id,
        cardKey: card.key,
        chosen,
        outcome,
        msTaken: msSince(lesson),
      })
    } catch (error) {
      // Unique (lesson_id, item_index): a concurrent submit already recorded it.
      if (!String((error as Error).message).includes('UNIQUE')) throw error
      return
    }
    if (outcome !== 'correct') {
      lesson.items = [...lesson.items, { type: 'card', key: card.key, review: true }]
      await lesson.save()
    }
  }

  protected async advance(lesson: Lesson, nextItem: boolean) {
    if (nextItem) {
      lesson.cursorItem += 1
      lesson.cursorLayer = 0
    } else {
      lesson.cursorLayer += 1
    }
    lesson.layerStartedAt = DateTime.now()
    if (lesson.cursorItem >= lesson.items.length) {
      lesson.status = 'done'
      lesson.finishedAt = DateTime.now()
    }
    await lesson.save()
  }
}

function msSince(lesson: Lesson) {
  return Math.round(-lesson.layerStartedAt.diffNow().as('milliseconds'))
}

function cardFeedbackFor(question: CardQuestion, attempt: CardAttempt): CardFeedback {
  const picked = question.options.find((o) => o.id === attempt.chosen) ?? null
  return {
    outcome: attempt.outcome,
    options: question.options.map((option) => ({
      option,
      mark: mark(option.role, option.id === attempt.chosen),
      picked: option.id === attempt.chosen,
    })),
    picked,
  }
}

/** A card with an answer to give: question, slots or drill. */
function asks(position: CardPosition) {
  return position.question !== null || position.slots !== null
}

function stepToken(position: Position) {
  const step = position.type === 'problem' ? position.steps.indexOf(position.step) : 0
  return `${position.itemIndex}.${step}`
}

function mark(role: string, isPicked: boolean): Mark {
  if (role === 'correct') return 'right'
  if (role === 'overkill') return 'overkill'
  return isPicked ? 'picked-wrong' : 'none'
}

function feedbackFor(question: Question, attempt: Attempt): Feedback {
  const picked = question.options.find((o) => o.id === attempt.chosen)
  return {
    outcome: attempt.outcome,
    options: question.options.map((option) => {
      const isPicked = option.id === attempt.chosen
      return {
        id: option.id,
        text: option.text,
        textEs: option.textEs ?? null,
        mark: mark(option.role, isPicked),
        picked: isPicked,
      }
    }),
    pickedWhy: picked?.why ?? null,
    pickedWhyEs: picked?.whyEs ?? null,
    expectedText: question.expected.text,
    expectedTextEs: question.expected.textEs ?? null,
    explanation: question.explanation,
    explanationEs: question.explanationEs,
  }
}

function drillFeedbackFor(drill: Drill, attempt: DrillAttempt): DrillFeedback {
  return {
    outcome: attempt.outcome,
    options: drill.options.map((option) => {
      const isPicked = option.id === attempt.chosen
      return {
        id: option.id,
        text: option.text,
        textKey: option.textKey,
        mark: mark(option.role, isPicked),
        picked: isPicked,
      }
    }),
  }
}

function labelFor(kind: string) {
  return KIND_LABELS[kind] ?? kind.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}
