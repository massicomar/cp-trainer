import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import type {
  BigOFile,
  ContentIssue,
  CourseFile,
  DiagramCard,
  LoadedContent,
  LoadedDrills,
  LoadedProblem,
  LoadedUnit,
  ProblemFile,
  SlotsCard,
  SubjectDrillsFile,
  TaxonomyFile,
  UnitFile,
} from '#types/content'

export type LoadResult =
  { ok: true; content: LoadedContent } | { ok: false; errors: ContentIssue[] }

/**
 * What a single draft is checked against: the synced taxonomy and problems.
 */
export interface DraftWorld {
  subjectIds: Set<string>
  techniqueSubject: Map<string, string>
  problemIds: Set<string>
}

/**
 * Layers 1 and 2 get these keys, so an extraLayer can't use them.
 */
export const GENERATED_LAYER_KEYS = ['subject', 'technique'] as const

/**
 * Reads the content repo and checks it before anything reaches the database.
 *
 * Validation uses the repo's own JSON Schemas (schema/*.schema.json), plus the
 * cross-file checks the app depends on: one intended answer, every id
 * referenced exists, extra layers are well formed, drills are consistent,
 * and the lesson rules of validate.ts check 10 (courses and units). Authoring
 * rules that don't affect the app (URL allowlist, leak lint, no deletions)
 * stay in the content repo's CI.
 */
export default class ContentLoader {
  async load(root: string): Promise<LoadResult> {
    const errors: ContentIssue[] = []
    const err = (file: string, message: string) => errors.push({ file, message })

    let validateProblem: ValidateFunction
    let validateTaxonomy: ValidateFunction
    try {
      const ajv = new Ajv2020({ allErrors: true, strict: true })
      addFormats.default(ajv)
      validateProblem = ajv.compile(await readJson(join(root, 'schema/problem.schema.json')))
      validateTaxonomy = ajv.compile(await readJson(join(root, 'schema/taxonomy.schema.json')))
    } catch (error) {
      err('schema/', `cannot load the JSON Schemas: ${messageOf(error)}`)
      return { ok: false, errors }
    }

    /**
     * Taxonomy. Problems are checked against it, so stop here if it's broken.
     */
    let taxonomy: TaxonomyFile
    try {
      taxonomy = await readJson<TaxonomyFile>(join(root, 'taxonomy.json'))
    } catch (error) {
      err('taxonomy.json', messageOf(error))
      return { ok: false, errors }
    }
    if (!validateTaxonomy(taxonomy)) {
      for (const e of validateTaxonomy.errors ?? []) err('taxonomy.json', schemaMessage(e))
      return { ok: false, errors }
    }

    const subjectIds = new Set<string>()
    const techniqueSubject = new Map<string, string>()
    for (const subject of taxonomy.subjects) {
      if (subjectIds.has(subject.id)) err('taxonomy.json', `duplicate subject ${subject.id}`)
      subjectIds.add(subject.id)
      for (const technique of subject.techniques) {
        if (techniqueSubject.has(technique.id)) {
          err('taxonomy.json', `duplicate technique ${technique.id}`)
        }
        if (!technique.id.startsWith(`${subject.id}.`)) {
          err('taxonomy.json', `technique ${technique.id} must start with "${subject.id}."`)
        }
        techniqueSubject.set(technique.id, subject.id)
      }
    }
    for (const subject of taxonomy.subjects) {
      for (const technique of subject.techniques) {
        for (const other of technique.confusableWith ?? []) {
          if (!techniqueSubject.has(other)) {
            err('taxonomy.json', `${technique.id}.confusableWith: unknown technique ${other}`)
          }
        }
      }
    }

    /**
     * Problems.
     */
    let paths: string[]
    try {
      paths = await listJsonFiles(join(root, 'problems'))
    } catch (error) {
      err('problems/', messageOf(error))
      return { ok: false, errors }
    }

    const problems = new Map<string, LoadedProblem>()
    for (const path of paths) {
      const file = relative(root, path).split(sep).join('/')
      const bytes = await readFile(path)

      let problem: ProblemFile
      try {
        problem = JSON.parse(bytes.toString('utf8'))
      } catch (error) {
        err(file, `invalid JSON: ${messageOf(error)}`)
        continue
      }
      if (!validateProblem(problem)) {
        for (const e of validateProblem.errors ?? []) err(file, schemaMessage(e))
        continue
      }

      const existing = problems.get(problem.id)
      if (existing) {
        err(file, `duplicate id ${problem.id} (also in ${existing.file})`)
        continue
      }
      problems.set(problem.id, {
        problem,
        file,
        hash: createHash('sha256').update(bytes).digest('hex'),
      })

      this.checkAnswers(problem, file, subjectIds, techniqueSubject, err)
      this.checkExtraLayers(problem, file, err)
      this.checkSpanish(problem, file, err)
    }

    for (const { problem, file } of problems.values()) {
      for (const id of problem.pairWith ?? []) {
        if (id === problem.id) err(file, 'pairWith references itself')
        else if (!problems.has(id)) err(file, `pairWith: unknown problem ${id}`)
      }
    }

    const drills = await this.loadDrills(root, taxonomy, err)
    const { courses, units } = await this.loadLessons(root, taxonomy, problems, drills, err)

    if (errors.length) return { ok: false, errors }
    return {
      ok: true,
      content: { taxonomy, problems: [...problems.values()], drills, courses, units },
    }
  }

  /**
   * units/<subject>/<name>.json (lessons) and courses/<subject>.json (their
   * order), the rules of validate.ts check 10. Both folders are optional.
   */
  protected async loadLessons(
    root: string,
    taxonomy: TaxonomyFile,
    problems: Map<string, LoadedProblem>,
    drills: LoadedDrills,
    err: (file: string, message: string) => void
  ): Promise<{ courses: CourseFile[]; units: LoadedUnit[] }> {
    const unitPaths = await listJsonFiles(join(root, 'units')).catch(() => [] as string[])
    const coursePaths = await listJsonFiles(join(root, 'courses')).catch(() => [] as string[])
    if (!unitPaths.length && !coursePaths.length) return { courses: [], units: [] }

    let validateUnit: ValidateFunction
    let validateCourse: ValidateFunction
    try {
      const ajv = new Ajv2020({ allErrors: true, strict: true })
      addFormats.default(ajv)
      validateUnit = ajv.compile(await readJson(join(root, 'schema/unit.schema.json')))
      validateCourse = ajv.compile(await readJson(join(root, 'schema/course.schema.json')))
    } catch (error) {
      err('schema/', `cannot load the lesson JSON Schemas: ${messageOf(error)}`)
      return { courses: [], units: [] }
    }

    const subjectOf = new Map(taxonomy.subjects.map((s) => [s.id, s]))
    const techniqueSubject = new Map(
      taxonomy.subjects.flatMap((s) => s.techniques.map((t) => [t.id, s.id] as const))
    )
    const drillIds = new Set(
      drills.subjects.flatMap(({ drills: d }) => d.algorithms.map((a) => `${d.subject}:${a.id}`))
    )

    const units = new Map<string, LoadedUnit>()
    // Ids of units that failed their schema, so courses don't also call them unknown.
    const invalid = new Set<unknown>()
    for (const path of unitPaths) {
      const file = relative(root, path).split(sep).join('/')
      const bytes = await readFile(path)
      let unit: UnitFile
      try {
        unit = JSON.parse(bytes.toString('utf8'))
      } catch (error) {
        err(file, `invalid JSON: ${messageOf(error)}`)
        continue
      }
      if (!validateUnit(unit)) {
        for (const e of lessonSchemaErrors(validateUnit.errors)) err(file, e)
        invalid.add((unit as { id?: unknown } | null)?.id)
        continue
      }

      const [subjectId, name] = unit.id.split('.')
      if (file !== `units/${subjectId}/${name}.json`) {
        err(file, `unit ${unit.id} must be units/${subjectId}/${name}.json`)
      }
      const existing = units.get(unit.id)
      if (existing) {
        err(file, `duplicate id ${unit.id} (also in ${existing.file})`)
        continue
      }
      units.set(unit.id, { unit, file, hash: createHash('sha256').update(bytes).digest('hex') })

      const subject = subjectOf.get(subjectId)
      if (!subject) err(file, `unknown subject ${subjectId}`)
      else if (subject.hidden) err(file, `subject ${subjectId} is hidden`)
      for (const id of unit.techniques) {
        const owner = techniqueSubject.get(id)
        if (!owner) err(file, `unknown technique ${id}`)
        else if (owner !== subjectId)
          err(file, `technique ${id} belongs to ${owner}, not ${subjectId}`)
      }
      this.checkCards(unit, file, problems, drillIds, err)
    }

    const courses: CourseFile[] = []
    // unit id → where a course lists it
    const listed = new Map<string, string>()
    for (const path of coursePaths) {
      const file = relative(root, path).split(sep).join('/')
      let course: CourseFile
      try {
        course = await readJson<CourseFile>(path)
      } catch (error) {
        err(file, `invalid JSON: ${messageOf(error)}`)
        continue
      }
      if (!validateCourse(course)) {
        for (const e of lessonSchemaErrors(validateCourse.errors)) err(file, e)
        continue
      }
      if (file !== `courses/${course.subject}.json`) {
        err(file, `file name must be courses/${course.subject}.json`)
      }
      const subject = subjectOf.get(course.subject)
      if (!subject) err(file, `unknown subject ${course.subject}`)
      else if (subject.hidden) err(file, `subject ${course.subject} is hidden`)

      const sectionIds = new Set<string>()
      for (const section of course.sections) {
        if (sectionIds.has(section.id)) err(file, `duplicate section id ${section.id}`)
        sectionIds.add(section.id)
        for (const id of section.units) {
          const where = listed.get(id)
          if (where) err(file, `section ${section.id}: unit ${id} is already in ${where}`)
          listed.set(id, `${file} (${section.id})`)
          if (invalid.has(id)) continue
          if (!units.has(id)) err(file, `section ${section.id}: unknown unit ${id}`)
          else if (!id.startsWith(`${course.subject}.`)) {
            err(file, `section ${section.id}: unit ${id} isn't a ${course.subject} unit`)
          }
        }
      }
      courses.push(course)
    }
    for (const { unit, file } of units.values()) {
      if (!listed.has(unit.id)) {
        err(file, `unit ${unit.id} isn't in any course (courses/<subject>.json)`)
      }
    }

    return { courses, units: [...units.values()] }
  }

  protected checkCards(
    unit: UnitFile,
    file: string,
    problems: Map<string, LoadedProblem>,
    drillIds: Set<string>,
    err: (file: string, message: string) => void
  ) {
    const keys = new Set<string>()
    for (const card of unit.cards) {
      if (keys.has(card.key)) err(file, `duplicate card key ${card.key}`)
      keys.add(card.key)
      const at = `card ${card.key}`

      if (card.type === 'question') {
        const ids = card.options.map((o) => o.id)
        if (new Set(ids).size !== ids.length) err(file, `${at}: duplicate option ids`)
        for (const id of card.accepted) {
          if (!ids.includes(id)) err(file, `${at}: accepted "${id}" is not an option`)
        }
        if (card.accepted.length >= ids.length) err(file, `${at}: every option is accepted`)
        for (const field of ['options', 'why'] as const) {
          for (const id of Object.keys(card.es?.[field] ?? {})) {
            if (!ids.includes(id)) err(file, `${at}: es.${field} has no option ${id}`)
          }
        }
      } else if (card.type === 'slots') {
        checkSlots(card, file, at, err)
      } else if (card.type === 'drill') {
        if (!drillIds.has(card.algorithm)) {
          err(file, `${at}: unknown drill ${card.algorithm} (drills/<subject>.json)`)
        }
      } else if (card.type === 'apply') {
        for (const id of card.problems) {
          const entry = problems.get(id)
          if (!entry) {
            err(file, `${at}: unknown problem ${id}`)
            continue
          }
          const { problem } = entry
          const intended = problem.answers.techniques.find((t) => t.role === 'intended')?.id
          if (!intended || !unit.techniques.includes(intended)) {
            err(file, `${at}: ${id}'s intended technique (${intended}) isn't one of the unit's`)
          }
          if (problem.deprecated) err(file, `${at}: ${id} is deprecated`)
          else if (unit.status === 'ready' && problem.status !== 'ready') {
            err(file, `${at}: the unit is ready but ${id} is a draft`)
          }
          const missing = missingSpanish(problem)
          if (unit.status === 'ready' && missing.length) {
            err(file, `${at}: the unit is ready but ${id} has no Spanish ${missing.join(', ')}`)
          }
        }
      } else if (card.type === 'diagram') {
        checkDiagram(card, file, at, err)
      }
    }
  }

  /**
   * drills/big-o.json (the table generated drills use) and drills/<subject>.json
   * (algorithms with their complexity). The folder is optional.
   */
  protected async loadDrills(
    root: string,
    taxonomy: TaxonomyFile,
    err: (file: string, message: string) => void
  ): Promise<LoadedDrills> {
    const drills: LoadedDrills = { bigO: null, subjects: [] }
    let entries: string[]
    try {
      entries = await readdir(join(root, 'drills'))
    } catch {
      return drills
    }
    const names = entries.filter((n) => n.endsWith('.json')).sort()
    if (!names.length) return drills

    let validateBigO: ValidateFunction
    let validateSubject: ValidateFunction
    try {
      const ajv = new Ajv2020({ allErrors: true, strict: true })
      addFormats.default(ajv)
      validateBigO = ajv.compile(await readJson(join(root, 'schema/big-o.schema.json')))
      validateSubject = ajv.compile(await readJson(join(root, 'schema/subject-drills.schema.json')))
    } catch (error) {
      err('schema/', `cannot load the drill JSON Schemas: ${messageOf(error)}`)
      return drills
    }

    for (const name of names) {
      const file = `drills/${name}`
      let data: unknown
      try {
        data = await readJson(join(root, file))
      } catch (error) {
        err(file, `invalid JSON: ${messageOf(error)}`)
        continue
      }

      if (name === 'big-o.json') {
        if (!validateBigO(data)) {
          for (const e of validateBigO.errors ?? []) err(file, schemaMessage(e))
          continue
        }
        const table = data as BigOFile
        const ids = table.complexities.map((c) => c.id)
        if (new Set(ids).size !== ids.length) err(file, 'duplicate complexity id')
        table.complexities.forEach((c, i) => {
          const previous = table.complexities[i - 1]
          if (previous && c.maxN > previous.maxN) {
            err(file, `${c.id}: maxN is larger than ${previous.id}'s, which grows slower`)
          }
        })
        drills.bigO = table
        continue
      }

      if (!validateSubject(data)) {
        for (const e of validateSubject.errors ?? []) err(file, schemaMessage(e))
        continue
      }
      const subjectDrills = data as SubjectDrillsFile
      const subject = taxonomy.subjects.find((s) => s.id === subjectDrills.subject)
      if (name !== `${subjectDrills.subject}.json`) {
        err(file, `file name must be ${subjectDrills.subject}.json`)
      }
      if (!subject) err(file, `unknown subject ${subjectDrills.subject}`)
      else if (subject.hidden)
        err(file, `subject ${subject.id} is hidden; its drills can't be asked`)
      const seen = new Set<string>()
      for (const algorithm of subjectDrills.algorithms) {
        if (seen.has(algorithm.id)) err(file, `duplicate algorithm id ${algorithm.id}`)
        seen.add(algorithm.id)
        const plain = (latex: string) => latex.replace(/\s+/g, '')
        if (algorithm.wrong.some((w) => plain(w) === plain(algorithm.complexity))) {
          err(file, `${algorithm.id}: a wrong option equals the right complexity`)
        }
        if (new Set(algorithm.wrong.map(plain)).size !== algorithm.wrong.length) {
          err(file, `${algorithm.id}: two wrong options are the same`)
        }
      }
      drills.subjects.push({ file, drills: subjectDrills })
    }
    return drills
  }

  /**
   * Checks a single problem that isn't on disk (the contribute page), with
   * the same schema and cross-reference rules `load` applies, against the
   * synced taxonomy and problem ids.
   */
  async checkDraft(root: string, problem: unknown, world: DraftWorld): Promise<string[]> {
    const messages: string[] = []
    const err = (_file: string, message: string) => messages.push(message)

    let validateProblem: ValidateFunction
    try {
      const ajv = new Ajv2020({ allErrors: true, strict: true })
      addFormats.default(ajv)
      validateProblem = ajv.compile(await readJson(join(root, 'schema/problem.schema.json')))
    } catch (error) {
      return [`cannot load the JSON Schema: ${messageOf(error)}`]
    }
    if (!validateProblem(problem)) {
      return (validateProblem.errors ?? []).map(schemaMessage)
    }

    const file = problem as ProblemFile
    this.checkAnswers(file, '', world.subjectIds, world.techniqueSubject, err)
    this.checkExtraLayers(file, '', err)
    this.checkSpanish(file, '', err)
    for (const id of file.pairWith ?? []) {
      if (id === file.id) err('', 'pairWith references itself')
      else if (!world.problemIds.has(id)) err('', `pairWith: unknown problem ${id}`)
    }
    return messages
  }

  protected checkAnswers(
    problem: ProblemFile,
    file: string,
    subjectIds: Set<string>,
    techniqueSubject: Map<string, string>,
    err: (file: string, message: string) => void
  ) {
    const { subjects, techniques } = problem.answers
    const intendedSubjects = subjects.filter((s) => s.role === 'intended')
    const intendedTechniques = techniques.filter((t) => t.role === 'intended')
    if (intendedSubjects.length !== 1) err(file, 'answers.subjects needs exactly one "intended"')
    if (intendedTechniques.length !== 1) {
      err(file, 'answers.techniques needs exactly one "intended"')
    }
    if (new Set(subjects.map((s) => s.id)).size !== subjects.length) {
      err(file, 'answers.subjects lists a subject twice')
    }
    if (new Set(techniques.map((t) => t.id)).size !== techniques.length) {
      err(file, 'answers.techniques lists a technique twice')
    }

    const listedSubjects = new Set(subjects.map((s) => s.id))
    for (const subject of subjects) {
      if (!subjectIds.has(subject.id)) err(file, `answers.subjects: unknown subject ${subject.id}`)
    }
    for (const technique of techniques) {
      const owner = techniqueSubject.get(technique.id)
      if (!owner) {
        err(file, `answers.techniques: unknown technique ${technique.id}`)
      } else if (!listedSubjects.has(owner)) {
        err(file, `technique ${technique.id} belongs to ${owner}, which isn't in answers.subjects`)
      }
    }

    const intendedSubject = intendedSubjects[0]?.id
    const intendedTechnique = intendedTechniques[0]?.id
    if (
      intendedSubject &&
      intendedTechnique &&
      techniqueSubject.get(intendedTechnique) !== intendedSubject
    ) {
      err(file, `the intended technique must belong to the intended subject (${intendedSubject})`)
    }

    for (const id of problem.appearsIn ?? []) {
      if (!subjectIds.has(id)) err(file, `appearsIn: unknown subject ${id}`)
    }
    for (const id of problem.distractors ?? []) {
      if (!techniqueSubject.has(id)) err(file, `distractors: unknown technique ${id}`)
      if (techniques.some((t) => t.id === id))
        err(file, `distractor ${id} is also a correct answer`)
    }
  }

  protected checkExtraLayers(
    problem: ProblemFile,
    file: string,
    err: (file: string, message: string) => void
  ) {
    const keys = new Set<string>()
    for (const layer of problem.extraLayers ?? []) {
      if (keys.has(layer.key)) err(file, `duplicate layer key ${layer.key}`)
      keys.add(layer.key)
      if ((GENERATED_LAYER_KEYS as readonly string[]).includes(layer.key)) {
        err(file, `layer key "${layer.key}" is reserved for the generated layer`)
      }

      const optionIds = layer.options.map((o) => o.id)
      if (new Set(optionIds).size !== optionIds.length) {
        err(file, `layer ${layer.key}: duplicate option ids`)
      }
      for (const id of layer.accepted) {
        if (!optionIds.includes(id))
          err(file, `layer ${layer.key}: accepted "${id}" is not an option`)
      }
      if (layer.accepted.length >= layer.options.length) {
        err(file, `layer ${layer.key}: every option is accepted`)
      }
    }
  }

  /**
   * The `es` block can only translate what exists in English.
   */
  protected checkSpanish(
    problem: ProblemFile,
    file: string,
    err: (file: string, message: string) => void
  ) {
    if (!problem.es) return
    const traps = problem.traps ?? []
    if (problem.es.traps && problem.es.traps.length !== traps.length) {
      err(file, `es.traps has ${problem.es.traps.length} entries, traps has ${traps.length}`)
    }
    for (const [key, layer] of Object.entries(problem.es.layers ?? {})) {
      const english = problem.extraLayers?.find((l) => l.key === key)
      if (!english) {
        err(file, `es.layers: no extra layer with key ${key}`)
        continue
      }
      for (const field of ['options', 'why'] as const) {
        for (const id of Object.keys(layer[field] ?? {})) {
          if (!english.options.some((o) => o.id === id)) {
            err(file, `es.layers.${key}.${field}: no option ${id}`)
          }
        }
      }
    }
  }
}

/**
 * What a lesson's apply step shows in Spanish that a problem's `es` doesn't
 * translate yet (D-116). A ready unit's apply problems need all of it.
 */
export function missingSpanish(problem: ProblemFile): string[] {
  const missing: string[] = []
  if (!problem.es?.summary && problem.summary) missing.push('summary')
  if (!problem.es?.explanation) missing.push('explanation')
  for (const layer of problem.extraLayers ?? []) {
    const es = problem.es?.layers?.[layer.key]
    if (!es?.prompt) missing.push(`layers.${layer.key}.prompt`)
    const options = layer.options.filter((o) => !es?.options?.[o.id]).map((o) => o.id)
    if (options.length) missing.push(`layers.${layer.key}.options (${options.join(', ')})`)
    if (!es?.explanation) missing.push(`layers.${layer.key}.explanation`)
  }
  return missing
}

/**
 * A slots card (D-128): ids unique, each chip goes in a real slot or none
 * (a fakeout), every slot takes exactly one chip, and `es` names real slots
 * and chips. Mirrors validate.ts check 10.
 */
function checkSlots(
  card: SlotsCard,
  file: string,
  at: string,
  err: (file: string, message: string) => void
) {
  const slotIds = card.slots.map((s) => s.id)
  const chipIds = card.chips.map((c) => c.id)
  if (new Set(slotIds).size !== slotIds.length) err(file, `${at}: duplicate slot ids`)
  if (new Set(chipIds).size !== chipIds.length) err(file, `${at}: duplicate chip ids`)
  for (const chip of card.chips) {
    if (chip.slot !== null && !slotIds.includes(chip.slot)) {
      err(file, `${at}: chip ${chip.id} goes in slot "${chip.slot}", which doesn't exist`)
    }
  }
  for (const id of slotIds) {
    const n = card.chips.filter((c) => c.slot === id).length
    if (n !== 1) err(file, `${at}: slot ${id} has ${n} chips; each slot takes exactly one`)
  }
  for (const id of Object.keys(card.es?.slots ?? {})) {
    if (!slotIds.includes(id)) err(file, `${at}: es.slots has no slot ${id}`)
  }
  for (const field of ['chips', 'why'] as const) {
    for (const id of Object.keys(card.es?.[field] ?? {})) {
      if (!chipIds.includes(id)) err(file, `${at}: es.${field} has no chip ${id}`)
    }
  }
}

/**
 * Data the schema can't check: indexes inside the size, one cellCost per
 * cell, even grid rows, frames that match their row labels and mark their
 * own cells.
 */
function checkDiagram(
  card: DiagramCard,
  file: string,
  at: string,
  err: (file: string, message: string) => void
) {
  if (card.kind === 'dp-1d') {
    const { size, base, recurrence } = card.data
    for (const index of Object.keys(base)) {
      if (Number(index) >= size) err(file, `${at}: base index ${index} is outside size ${size}`)
    }
    for (const offset of recurrence.offsets) {
      if (offset >= size) err(file, `${at}: offset ${offset} doesn't fit in size ${size}`)
    }
    const cellCost = recurrence.cellCost
    if (cellCost && cellCost.length !== size) {
      err(file, `${at}: cellCost has ${cellCost.length} numbers, but size is ${size}`)
    }
  } else if (card.kind === 'dp-2d') {
    if (card.data.recurrence === 'paths') {
      if (new Set(card.data.grid.map((row) => row.length)).size > 1) {
        err(file, `${at}: grid rows have different lengths`)
      }
    }
  } else {
    const { rows, frames } = card.data
    frames.forEach((frame, i) => {
      if (rows && frame.cells.length !== rows.length) {
        err(
          file,
          `${at}: frame ${i + 1} has ${frame.cells.length} rows, but rows names ${rows.length}`
        )
      }
      for (const [r, c] of frame.mark ?? []) {
        if (r >= frame.cells.length || c >= frame.cells[r].length) {
          err(file, `${at}: frame ${i + 1} marks [${r}, ${c}], outside its cells`)
        }
      }
    })
  }
}

/**
 * The unit schema picks a card's shape with if/then, so an "if" error is
 * noise: the "then" errors say what's wrong (as in validate.ts).
 */
function lessonSchemaErrors(errors: ErrorObject[] | null | undefined) {
  return (errors ?? []).filter((e) => e.keyword !== 'if').map(schemaMessage)
}

async function readJson<T = unknown>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T
}

async function listJsonFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
}

function schemaMessage(error: ErrorObject) {
  const where = error.instancePath || '/'
  const extra = error.params?.additionalProperty ? ` ("${error.params.additionalProperty}")` : ''
  return `schema ${where} ${error.message}${extra}`
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
