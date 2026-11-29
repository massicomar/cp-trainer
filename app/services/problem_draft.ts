import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inject } from '@adonisjs/core'
import contentConfig from '#config/content'
import Problem from '#models/problem'
import Catalog from '#services/catalog'
import ContentLoader from '#services/content_loader'
import { defaultLicense, leakedWords, sourceErrors } from '#services/content_rules'
import type { ProblemFile, ProblemLicense, ProblemSpanish } from '#types/content'

export interface DraftCheck {
  /** Things content CI would reject. */
  errors: string[]
  /** Fine for CI, but worth a look. */
  warnings: string[]
}

export interface DraftPreview {
  json: string
  /** The statement, for showing it with its math rendered. */
  statement: string
  /** Where the file goes in the content repo; null until there's an id and an intended subject. */
  path: string | null
  check: DraftCheck
  /** False while the form is still empty, so the page doesn't open with a wall of errors. */
  started: boolean
  downloadName: string
  downloadHref: string
  github: { url: string; prefilled: boolean } | null
}

export interface SchemaChoices {
  sources: string[]
  licenses: string[]
  scales: string[]
  tiers: string[]
  kinds: string[]
}

/** Authored option ids, in order. The schema allows 2–6 options per layer. */
const OPTION_IDS = 'abcdef'
/** GitHub refuses very long URLs; past this, only Copy / Download are offered. */
const MAX_GITHUB_URL = 8000

/**
 * The contribute page's logic: form fields → a problem file in the content
 * repo's format, checked the way content CI checks it. Nothing is stored.
 */
@inject()
export default class ProblemDraft {
  constructor(
    protected loader: ContentLoader,
    protected catalog: Catalog
  ) {}

  /**
   * A new problem, matching templates/problem.template.json's defaults.
   */
  blank(): ProblemFile {
    return {
      schemaVersion: 1,
      id: '',
      status: 'draft',
      author: '',
      collection: 'community',
      title: '',
      source: 'CSES',
      url: '',
      license: defaultLicense('CSES'),
      difficulty: { tier: 'medium', scale: 'estimate', value: 'M' },
      summary: '',
      constraints: { text: '', verified: false },
      answers: {
        subjects: [{ id: '', role: 'intended' }],
        techniques: [{ id: '', role: 'intended' }],
      },
      distractors: [],
      explanation: '',
      traps: [],
      pairWith: [],
      extraLayers: [],
      deprecated: false,
    }
  }

  /**
   * Builds the file from the form, in the same key order as the template and
   * the existing files. Empty rows are dropped; layer options get ids a, b, c…
   * in the order they're listed. The Spanish fields become the `es` block at
   * the end, which is left out when they're all empty.
   */
  fromForm(input: Record<string, any>): ProblemFile {
    const answers = (value: unknown) =>
      rows(value)
        .map((row) => ({ id: text(row?.id), role: text(row?.role) || 'accepted' }))
        .filter((row) => row.id) as ProblemFile['answers']['subjects']

    const layers = rows(input.layers)
      .map((layer) => {
        const options = rows(layer?.options)
          .map((option) => ({
            text: text(option?.text),
            textEs: text(option?.textEs),
            why: text(option?.why),
            whyEs: text(option?.whyEs),
            correct: isOn(option?.correct),
          }))
          .filter((option) => option.text)
        const ids = options.map((_, i) => OPTION_IDS[i] ?? `option${i + 1}`)
        const byId = (field: 'textEs' | 'whyEs') =>
          Object.fromEntries(
            options.flatMap((option, i) => (option[field] ? [[ids[i], option[field]]] : []))
          )
        const optionsEs = byId('textEs')
        const whyEs = byId('whyEs')
        const promptEs = text(layer?.promptEs)
        const explanationEs = text(layer?.explanationEs)
        return {
          layer: {
            key: text(layer?.key),
            kind: text(layer?.kind) || 'custom',
            prompt: text(layer?.prompt),
            options: options.map((option, i) => ({
              id: ids[i],
              text: option.text,
              ...(option.why ? { why: option.why } : {}),
            })),
            accepted: options.flatMap((option, i) => (option.correct ? [ids[i]] : [])),
            explanation: text(layer?.explanation),
          },
          es: {
            ...(promptEs ? { prompt: promptEs } : {}),
            ...(Object.keys(optionsEs).length ? { options: optionsEs } : {}),
            ...(explanationEs ? { explanation: explanationEs } : {}),
            ...(Object.keys(whyEs).length ? { why: whyEs } : {}),
          },
        }
      })
      .filter(({ layer }) => layer.key || layer.prompt || layer.options.length)

    // Traps are rows of English + Spanish (older forms post plain strings).
    const seen = new Set<string>()
    const traps = rows(input.traps)
      .map((row) =>
        typeof row === 'string'
          ? { en: text(row), es: '' }
          : { en: text(row?.en), es: text(row?.es) }
      )
      .filter((row) => row.en && !seen.has(row.en) && seen.add(row.en))

    // A per-problem license (Kattis) also names the author and the contest.
    const source = text(input.source)
    const license: ProblemLicense = {
      id: (text(input.license?.id) || defaultLicense(source).id) as ProblemLicense['id'],
    }
    const licenseAuthor = text(input.license?.author)
    if (licenseAuthor) license.author = licenseAuthor
    const licenseContest = text(input.license?.contest)
    if (licenseContest) license.contest = licenseContest

    const problem: Record<string, unknown> = {
      $schema: '../../schema/problem.schema.json',
      schemaVersion: 1,
      id: text(input.id),
      status: text(input.status) || 'draft',
      author: text(input.author),
      collection: text(input.collection) || 'community',
      title: text(input.title),
      source,
      url: text(input.url),
      license,
      difficulty: {
        tier: text(input.difficulty?.tier),
        scale: text(input.difficulty?.scale),
        value: text(input.difficulty?.value),
      },
      summary: text(input.summary),
      constraints: {
        text: text(input.constraints?.text),
        verified: isOn(input.constraints?.verified),
      },
      answers: {
        subjects: answers(input.subjects),
        techniques: answers(input.techniques),
      },
    }
    const appearsIn = strings(input.appearsIn)
    if (appearsIn.length) problem.appearsIn = appearsIn
    problem.distractors = strings(input.distractors)
    problem.explanation = text(input.explanation)
    problem.traps = traps.map((row) => row.en)
    problem.pairWith = strings(input.pairWith)
    problem.extraLayers = layers.map(({ layer }) => layer)
    const notes = text(input.notes)
    if (notes) problem.notes = notes
    problem.deprecated = isOn(input.deprecated)

    const es: ProblemSpanish = {}
    const summaryEs = text(input.summaryEs)
    if (summaryEs) es.summary = summaryEs
    const explanationEs = text(input.explanationEs)
    if (explanationEs) es.explanation = explanationEs
    if (traps.some((row) => row.es)) es.traps = traps.map((row) => row.es)
    const layersEs = layers.filter(({ layer, es: l }) => layer.key && Object.keys(l).length)
    if (layersEs.length) {
      es.layers = Object.fromEntries(layersEs.map(({ layer, es: l }) => [layer.key, l]))
    }
    if (Object.keys(es).length) problem.es = es

    return problem as unknown as ProblemFile
  }

  toJson(problem: ProblemFile) {
    return `${JSON.stringify(problem, null, 2)}\n`
  }

  path(problem: ProblemFile) {
    const subject = intendedSubject(problem)
    return problem.id && subject ? `problems/${subject}/${problem.id}.json` : null
  }

  /**
   * The file of an existing problem, for edit mode. Null if the id isn't in
   * the database or its file can't be read.
   */
  async load(id: string): Promise<ProblemFile | null> {
    const problem = await Problem.find(id)
    if (!problem) return null
    try {
      return JSON.parse(await readFile(join(contentConfig.dir, problem.sourcePath), 'utf8'))
    } catch {
      return null
    }
  }

  async check(problem: ProblemFile, editing: string | null): Promise<DraftCheck> {
    const [taxonomy, existing] = await Promise.all([
      this.catalog.taxonomy(),
      Problem.query().select('id'),
    ])
    const problemIds = new Set(existing.map((p) => p.id))

    const errors = await this.loader.checkDraft(contentConfig.dir, problem, {
      subjectIds: new Set(taxonomy.subjects.map((s) => s.id)),
      techniqueSubject: new Map(taxonomy.techniques.map((t) => [t.id, t.subjectId])),
      problemIds,
    })
    const warnings: string[] = []

    if (problem.id && problem.id !== editing && problemIds.has(problem.id)) {
      errors.push(`id ${problem.id} is already taken (ids are permanent; pick another)`)
    }
    errors.push(...sourceErrors(problem))
    const leaks = leakedWords(problem.summary ?? '')
    if (leaks.length) {
      // A warning, not an error: a copied statement can't be reworded. The
      // author decides whether the problem still works.
      const words = leaks.map((w) => `"${w}"`).join(', ')
      warnings.push(`the statement names the technique (${words}), which gives the answer away`)
    }
    const leaksEs = leakedWords(problem.es?.summary ?? '', true)
    if (leaksEs.length) {
      // The translation is ours, so this one can usually be reworded (D-116).
      const words = leaksEs.map((w) => `"${w}"`).join(', ')
      warnings.push(
        `the Spanish statement names the technique (${words}), which gives the answer away`
      )
    }
    if (problem.status === 'ready' && !problem.constraints?.verified) {
      warnings.push('ready, but the constraints are not marked as verified')
    }
    return { errors, warnings }
  }

  async preview(problem: ProblemFile, editing: string | null): Promise<DraftPreview> {
    const json = this.toJson(problem)
    const path = this.path(problem)
    const name = `${problem.id || 'problem'}.json`
    return {
      json,
      statement: problem.summary ?? '',
      path,
      check: await this.check(problem, editing),
      started: Boolean(problem.id || problem.title || problem.summary),
      downloadName: name,
      downloadHref: `data:application/json;charset=utf-8,${encodeURIComponent(json)}`,
      github: await this.githubLink(problem, json, editing),
    }
  }

  /**
   * New file: GitHub's editor pre-filled with the JSON (it forks and opens a
   * PR for people without write access). Existing file: its edit page, where
   * the JSON has to be pasted.
   */
  protected async githubLink(problem: ProblemFile, json: string, editing: string | null) {
    const subject = intendedSubject(problem)
    if (!problem.id || !subject) return null

    if (editing && editing === problem.id) {
      const existing = await Problem.find(editing)
      if (existing) {
        return {
          url: `${contentConfig.repoUrl}/edit/main/${existing.sourcePath}`,
          prefilled: false,
        }
      }
    }
    const query = new URLSearchParams({ filename: `${problem.id}.json`, value: json })
    const url = `${contentConfig.repoUrl}/new/main/problems/${subject}?${query}`
    return url.length <= MAX_GITHUB_URL ? { url, prefilled: true } : null
  }

  /**
   * Dropdown choices, read from the content repo's schema so they can't drift.
   */
  async choices(): Promise<SchemaChoices> {
    try {
      const schema = JSON.parse(
        await readFile(join(contentConfig.dir, 'schema/problem.schema.json'), 'utf8')
      )
      return {
        sources: schema.properties.source.enum,
        licenses: schema.properties.license?.properties.id.enum ?? ['own-words'],
        scales: schema.properties.difficulty.properties.scale.enum,
        tiers: schema.properties.difficulty.properties.tier.enum,
        kinds: schema.$defs.layer.properties.kind.enum,
      }
    } catch {
      return {
        sources: ['CSES'],
        licenses: ['own-words'],
        scales: ['estimate'],
        tiers: ['easy', 'medium', 'hard'],
        kinds: ['custom'],
      }
    }
  }
}

function intendedSubject(problem: ProblemFile) {
  return problem.answers?.subjects?.find((s) => s.role === 'intended')?.id ?? null
}

/**
 * Form arrays arrive as arrays, or as objects when indices are sparse or large.
 */
function rows(value: unknown): any[] {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') return Object.values(value)
  return []
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function strings(value: unknown) {
  return [...new Set(rows(value).map(text).filter(Boolean))]
}

function isOn(value: unknown) {
  return value === true || value === 'on' || value === 'true' || value === '1'
}
