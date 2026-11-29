import type Layer from '#models/layer'
import type { ProblemBundle, Taxonomy } from '#services/catalog'
import { seededRandom, shuffle, type Random } from '#services/random'
import type { OptionRole } from '#types/play'

export interface QuestionOption {
  id: string
  text: string
  /** Spanish text (extra layers of problems with a full `es`, D-116). */
  textEs?: string
  /** Authored note shown after picking this option (extra layers only). */
  why?: string
  whyEs?: string
  role: OptionRole
}

export interface Question {
  layer: Layer
  prompt: string
  /** Spanish prompt of an extra layer (D-116); generated layers translate theirs in the view. */
  promptEs: string | null
  options: QuestionOption[]
  /** The expected answer, named in the "works, but…" feedback for overkill picks. */
  expected: QuestionOption
  explanation: string | null
  /** Spanish version, when the content has one. */
  explanationEs: string | null
}

export interface QuestionContext {
  bundle: ProblemBundle
  taxonomy: Taxonomy
  /** The lesson's selected subjects. */
  sessionSubjects: string[]
  /** "<lessonId>:<layerId>": same seed, same options in the same order. */
  seed: string
  /** What the player picked on this problem's subject layer; null if not asked or given up. */
  subjectAnswer?: string | null
  /**
   * A lesson's apply step: the technique options are only these (learned on
   * the line + the lesson's own), see `applyTechniqueOptions`.
   */
  techniques?: string[] | null
}

/** A one-option apply question with nothing else to ask is filled up to this many. */
export const APPLY_FILLED_OPTIONS = 3

/** Wrong options next to the expected technique (4 options in total). */
export const WRONG_TECHNIQUES = 3
/** Chance that each overkill technique takes one of the wrong-option slots. */
export const OVERKILL_CHANCE = 0.5
/**
 * Chance that greedy / ad hoc takes a wrong slot when no distractor already
 * put one there. Any problem with small enough limits might look brute-forceable,
 * so they should keep showing up everywhere, just not on every question.
 */
export const ESCAPE_HATCH_CHANCE = 1 / 3

/**
 * Turns a problem's layers into the questions a player sees.
 *
 * - Layer 1 (subject): asked only when the session has 2+ subjects. Options
 *   are the session's subjects plus "None of these", in taxonomy order.
 * - Layer 2 (technique): the expected technique of the subject the player is
 *   working in, plus distractors (see `techniqueQuestion`), shuffled.
 * - Layers 3+ (authored): asked when the problem's intended subject is part
 *   of the session (or is hidden, as for distractors). Options shuffled.
 *
 * In a lesson's apply step (`techniques` given), the technique options are
 * limited, and a technique question left with one option is skipped (D-115).
 */
export default class QuestionBuilder {
  /**
   * The layers this session asks for a problem, in order.
   */
  steps(
    bundle: ProblemBundle,
    sessionSubjects: string[],
    taxonomy: Taxonomy,
    techniques: string[] | null = null
  ): Layer[] {
    const intended = intendedSubject(bundle)
    const intendedHidden = taxonomy.subjectById.get(intended)?.hidden ?? false
    const askSubject = sessionSubjects.length >= 2
    const askExtra = sessionSubjects.includes(intended) || intendedHidden
    const hasExtra = askExtra && bundle.layers.some((l) => !GENERATED.includes(l.kind))
    const askTechnique =
      !techniques ||
      !hasExtra ||
      applyTechniqueOptions(bundle, taxonomy, techniques, true).length > 1

    return bundle.layers.filter((layer) => {
      if (layer.kind === 'subject') return askSubject
      if (layer.kind === 'technique') return askTechnique
      return askExtra
    })
  }

  build(layer: Layer, context: QuestionContext): Question {
    if (layer.kind === 'subject') return this.subjectQuestion(layer, context)
    if (layer.kind === 'technique') return this.techniqueQuestion(layer, context)
    return this.authoredQuestion(layer, context)
  }

  /**
   * Which subject's techniques the technique layer is about:
   * - after a subject layer: the subject the player picked, if it's an
   *   accepted subject the problem lists a technique for; otherwise the
   *   intended subject (wrong answers and give-ups continue in the right one);
   * - in a single-subject session: that subject, if the problem is in the
   *   session as an accepted subject with its own technique; otherwise the
   *   intended subject.
   */
  techniqueSubject(context: QuestionContext): string {
    const { bundle, taxonomy, sessionSubjects } = context
    const intended = intendedSubject(bundle)
    const candidate =
      sessionSubjects.length >= 2 ? (context.subjectAnswer ?? null) : sessionSubjects[0]

    if (!candidate || candidate === intended) return intended
    const isAccepted = bundle.answers.some(
      (a) => a.kind === 'subject' && a.id === candidate && a.role === 'accepted'
    )
    const hasTechnique = bundle.answers.some(
      (a) => a.kind === 'technique' && taxonomy.techniqueById.get(a.id)?.subjectId === candidate
    )
    return isAccepted && hasTechnique ? candidate : intended
  }

  /**
   * Only the subjects the player picked, plus "None of these" (the hidden
   * subjects). When none of them is a correct subject (the problem is in the
   * session through `appearsIn`), "None of these" is the right answer.
   */
  protected subjectQuestion(
    layer: Layer,
    { bundle, taxonomy, sessionSubjects }: QuestionContext
  ): Question {
    const roles = rolesOf(bundle, 'subject')
    const intended = intendedSubject(bundle)
    const shown = taxonomy.subjects.filter((s) => s.hidden || sessionSubjects.includes(s.id))
    const options = shown.map((subject) => ({
      id: subject.id,
      text: subject.name,
      role: optionRole(roles.get(subject.id)),
    }))
    if (!options.some((o) => o.role === 'correct')) {
      for (const option of options) {
        if (taxonomy.subjectById.get(option.id)?.hidden) option.role = 'correct'
      }
    }
    // Without a hidden subject to fall back on, show the intended one.
    if (!options.some((o) => o.role === 'correct')) {
      const subject = taxonomy.subjectById.get(intended)
      options.push({ id: intended, text: subject?.name ?? intended, role: 'correct' })
    }
    return {
      layer,
      prompt: layer.prompt,
      promptEs: null,
      options,
      expected:
        options.find((o) => o.id === intended) ?? options.find((o) => o.role === 'correct')!,
      explanation: layer.explanationMd,
      explanationEs: layer.explanationEs,
    }
  }

  /**
   * The expected technique, then up to 3 wrong ones picked in this order:
   * the problem's `distractors` (any subject), the expected technique's
   * `confusableWith`, then other techniques of the same subject at random.
   * Correct answers (intended / accepted / overkill) are never wrong options.
   *
   * Two seeded adjustments then may take a wrong slot:
   * - each overkill technique, with OVERKILL_CHANCE;
   * - greedy / ad hoc (techniques of hidden subjects), with
   *   ESCAPE_HATCH_CHANCE, unless one is already there.
   */
  protected techniqueQuestion(layer: Layer, context: QuestionContext): Question {
    const { bundle, taxonomy } = context
    if (context.techniques) {
      const limited = applyTechniqueOptions(bundle, taxonomy, context.techniques, false)
      if (limited.length > 1) return this.limitedTechniqueQuestion(layer, context, limited)
    }
    const random = seededRandom(context.seed)
    const roles = rolesOf(bundle, 'technique')
    const subjectId = this.techniqueSubject(context)
    const subjectOf = (id: string) => taxonomy.techniqueById.get(id)?.subjectId

    const techniqueAnswers = bundle.answers.filter((a) => a.kind === 'technique')
    const expectedId =
      techniqueAnswers.find((a) => a.role === 'intended' && subjectOf(a.id) === subjectId)?.id ??
      techniqueAnswers.find((a) => a.role === 'accepted' && subjectOf(a.id) === subjectId)?.id ??
      techniqueAnswers.find((a) => a.role === 'intended')!.id
    const expected = taxonomy.techniqueById.get(expectedId)

    const overkill = techniqueAnswers
      .filter(
        (a) => a.role === 'overkill' && a.id !== expectedId && taxonomy.techniqueById.has(a.id)
      )
      .map((a) => a.id)
      .filter(() => random() < OVERKILL_CHANCE)

    const isWrong = (id: string) => taxonomy.techniqueById.has(id) && !roles.has(id)
    const sameSubject = taxonomy.techniques
      .filter((t) => t.subjectId === subjectId)
      .map((t) => t.id)
    const pool = unique([
      ...bundle.problem.distractors,
      ...(expected?.confusableWith ?? []),
      ...shuffle(sameSubject, random),
    ]).filter(isWrong)

    const slots = Math.max(0, WRONG_TECHNIQUES - overkill.length)
    let wrong = pool.slice(0, slots)
    wrong = withEscapeHatch(wrong, slots, taxonomy, isWrong, random)

    const option = (id: string) => ({
      id,
      text: taxonomy.techniqueById.get(id)?.name ?? id,
      role: optionRole(roles.get(id)),
    })
    const expectedOption = option(expectedId)
    return {
      layer,
      prompt: layer.prompt,
      promptEs: null,
      options: shuffle([expectedOption, ...overkill.map(option), ...wrong.map(option)], random),
      expected: expectedOption,
      explanation: layer.explanationMd,
      explanationEs: layer.explanationEs,
    }
  }

  /**
   * The apply step's technique question: only the given techniques, shuffled
   * the same way as the round's.
   */
  protected limitedTechniqueQuestion(
    layer: Layer,
    { bundle, taxonomy, seed }: QuestionContext,
    ids: string[]
  ): Question {
    const random = seededRandom(seed)
    const roles = rolesOf(bundle, 'technique')
    const options = ids.map((id) => ({
      id,
      text: taxonomy.techniqueById.get(id)?.name ?? id,
      role: optionRole(roles.get(id)),
    }))
    const intended = bundle.answers.find((a) => a.kind === 'technique' && a.role === 'intended')!
    return {
      layer,
      prompt: layer.prompt,
      promptEs: null,
      options: shuffle(options, random),
      expected: options.find((o) => o.id === intended.id)!,
      explanation: layer.explanationMd,
      explanationEs: layer.explanationEs,
    }
  }

  protected authoredQuestion(layer: Layer, context: QuestionContext): Question {
    const random = seededRandom(context.seed)
    const options = (layer.options ?? []).map((o) => ({
      id: o.id,
      text: o.text,
      textEs: o.textEs,
      why: o.why,
      whyEs: o.whyEs,
      role: (layer.accepted.includes(o.id) ? 'correct' : 'wrong') as OptionRole,
    }))
    return {
      layer,
      prompt: layer.prompt,
      promptEs: layer.promptEs,
      options: shuffle(options, random),
      expected: options.find((o) => o.role === 'correct')!,
      explanation: layer.explanationMd,
      explanationEs: layer.explanationEs,
    }
  }
}

const GENERATED = ['subject', 'technique']

/**
 * The technique options of a lesson's apply step (plan §12.5): the given ones
 * (learned on the line + the lesson's own) and the expected technique.
 * Unless `bare`, a single option on a problem with no extra layer to ask
 * instead is filled with the problem's own `distractors` (D-115).
 */
export function applyTechniqueOptions(
  bundle: ProblemBundle,
  taxonomy: Taxonomy,
  techniques: string[],
  bare: boolean
): string[] {
  const intended = bundle.answers.find((a) => a.kind === 'technique' && a.role === 'intended')!
  const ids = unique([...techniques, intended.id]).filter((id) => taxonomy.techniqueById.has(id))
  if (bare || ids.length > 1) return ids
  for (const id of bundle.problem.distractors) {
    if (ids.length >= APPLY_FILLED_OPTIONS) break
    if (taxonomy.techniqueById.has(id) && !ids.includes(id)) ids.push(id)
  }
  return ids
}

export function intendedSubject(bundle: ProblemBundle) {
  return bundle.answers.find((a) => a.kind === 'subject' && a.role === 'intended')!.id
}

function rolesOf(bundle: ProblemBundle, kind: 'subject' | 'technique') {
  return new Map(bundle.answers.filter((a) => a.kind === kind).map((a) => [a.id, a.role]))
}

function optionRole(role: string | undefined): OptionRole {
  if (role === 'intended' || role === 'accepted') return 'correct'
  if (role === 'overkill') return 'overkill'
  return 'wrong'
}

function unique<T>(items: T[]) {
  return [...new Set(items)]
}

/**
 * Maybe puts greedy or ad hoc into the wrong options (replacing the last one
 * when they're full), unless one is already there.
 */
function withEscapeHatch(
  wrong: string[],
  slots: number,
  taxonomy: Taxonomy,
  isWrong: (id: string) => boolean,
  random: Random
) {
  const hatch = taxonomy.techniques
    .filter((t) => taxonomy.subjectById.get(t.subjectId)?.hidden && isWrong(t.id))
    .map((t) => t.id)
  if (!slots || !hatch.length || wrong.some((id) => hatch.includes(id))) return wrong
  if (random() >= ESCAPE_HATCH_CHANCE) return wrong

  const pick = hatch[Math.floor(random() * hatch.length)]
  return wrong.length < slots ? [...wrong, pick] : [...wrong.slice(0, slots - 1), pick]
}
