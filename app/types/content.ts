/**
 * Shapes of the files in the cp-trainer-content repo. The JSON Schemas in that
 * repo (schema/*.schema.json) are the source of truth; these types mirror them.
 */

export type AnswerRole = 'intended' | 'accepted' | 'overkill'
export type Tier = 'easy' | 'medium' | 'hard'
export type ProblemStatus = 'draft' | 'ready'
export type Collection = 'official' | 'community'

export interface RoleRef {
  id: string
  role: AnswerRole
}

export interface LayerOption {
  id: string
  text: string
  why?: string
}

/** An option as the app stores it: with its Spanish text and `why` from the `es` block. */
export interface StoredLayerOption extends LayerOption {
  textEs?: string
  whyEs?: string
}

export interface ExtraLayerFile {
  key: string
  kind: string
  prompt: string
  options: LayerOption[]
  accepted: string[]
  explanation: string
}

/**
 * Under what terms a problem's statement is in the content repo (D-133):
 * `own-words` when we wrote it, otherwise the license of the judge's text.
 * `author` and `contest` come with a per-problem license (Kattis).
 */
export interface ProblemLicense {
  id: LicenseId
  author?: string
  contest?: string
}

export type LicenseId = 'own-words' | 'cc-by-nc-sa-4.0' | 'codeforces' | 'cc-by-sa-3.0'

export interface ProblemFile {
  schemaVersion: 1
  id: string
  status: ProblemStatus
  /** GitHub username of whoever added the problem. */
  author: string
  collection: Collection
  title: string
  source: string
  url: string
  license: ProblemLicense
  difficulty: { tier: Tier; scale: string; value: string }
  summary: string
  constraints: { text: string; verified: boolean }
  answers: { subjects: RoleRef[]; techniques: RoleRef[] }
  appearsIn?: string[]
  distractors?: string[]
  explanation: string
  traps?: string[]
  pairWith?: string[]
  extraLayers?: ExtraLayerFile[]
  notes?: string
  deprecated: boolean
  /** Spanish versions of the texts that explain; anything missing falls back to English. */
  es?: ProblemSpanish
}

export interface ProblemSpanish {
  /** The statement; needed when a ready lesson uses the problem in its apply step. */
  summary?: string
  explanation?: string
  /** Same order as `traps`; an empty string falls back to the English entry. */
  traps?: string[]
  /** Keyed by extra layer key; `options` and `why` keyed by option id. */
  layers?: Record<
    string,
    {
      prompt?: string
      options?: Record<string, string>
      explanation?: string
      why?: Record<string, string>
    }
  >
}

export interface TaxonomyFile {
  schemaVersion: 1
  subjects: {
    id: string
    name: string
    hidden?: boolean
    techniques: { id: string; name: string; confusableWith?: string[] }[]
  }[]
}

/** Growth functions the drills know how to evaluate (drills/big-o.json). */
export const COMPLEXITY_IDS = [
  '1',
  'log-n',
  'n',
  'n-log-n',
  'n2',
  'n2-log-n',
  'n3',
  '2n',
  'n-2n',
  'n-fact',
] as const
export type ComplexityId = (typeof COMPLEXITY_IDS)[number]

export interface Complexity {
  id: ComplexityId
  /** LaTeX without $ delimiters, e.g. O(n \log n). */
  label: string
  /** The largest n that fits in one second; 1e18 means any n. */
  maxN: number
}

/** drills/big-o.json */
export interface BigOFile {
  schemaVersion: 1
  opsPerSecond: number
  /** In order of growth, slowest first. */
  complexities: Complexity[]
  nValues: number[]
}

export interface AlgorithmDrillFile {
  id: string
  name: string
  /** LaTeX without $ delimiters. */
  complexity: string
  wrong: string[]
  explanation: string
  es?: { explanation?: string }
}

/** drills/<subject>.json */
export interface SubjectDrillsFile {
  schemaVersion: 1
  subject: string
  algorithms: AlgorithmDrillFile[]
}

export interface LoadedDrills {
  /** Null when the repo has no drills/big-o.json. */
  bigO: BigOFile | null
  subjects: { file: string; drills: SubjectDrillsFile }[]
}

export interface LoadedProblem {
  problem: ProblemFile
  /** Path relative to the content root, e.g. problems/dp/cses-1158.json */
  file: string
  /** sha256 of the file bytes */
  hash: string
}

/** courses/<subject>.json: a line's lessons in suggested order, in sections. */
export interface CourseFile {
  schemaVersion: 1
  subject: string
  sections: { id: string; name: string; nameEs?: string; units: string[] }[]
}

export interface TextCard {
  type: 'idea' | 'signals' | 'recap'
  key: string
  md: string
  es?: string
}

export interface QuestionCard {
  type: 'question'
  key: string
  prompt: string
  options: LayerOption[]
  accepted: string[]
  explanation: string
  es?: {
    prompt?: string
    options?: Record<string, string>
    why?: Record<string, string>
    explanation?: string
  }
}

/**
 * Sort chips into labeled slots (D-128): each slot takes exactly one chip; a
 * chip whose slot is null is a fakeout and belongs nowhere.
 */
export interface SlotsCard {
  type: 'slots'
  key: string
  prompt: string
  slots: { id: string; label: string }[]
  chips: { id: string; text: string; slot: string | null; why: string }[]
  explanation: string
  es?: {
    prompt?: string
    /** Slot labels, by slot id. */
    slots?: Record<string, string>
    /** Chip texts, by chip id. */
    chips?: Record<string, string>
    why?: Record<string, string>
    explanation?: string
  }
}

export interface DrillCard {
  type: 'drill'
  key: string
  /** "<subject>:<algorithm id>", a drill_items id. */
  algorithm: string
}

export interface ApplyCard {
  type: 'apply'
  key: string
  problems: string[]
}

export interface Dp1dData {
  size: number
  base: Record<string, number>
  recurrence: {
    op: 'sum' | 'min' | 'max'
    offsets: number[]
    /** Added to each source (fewest coins: 1). */
    cost?: number
    /** One per cell, added once to the op's result (D-128); base cells keep their value. */
    cellCost?: number[]
  }
}

export type Dp2dData =
  | { recurrence: 'paths'; grid: string[] }
  | { recurrence: 'lcs'; a: string; b: string }
  | { recurrence: 'knapsack'; items: { weight: number; value: number }[]; capacity: number }

export interface FramesData {
  rows?: string[]
  frames: {
    cells: (number | string | null)[][]
    mark?: [number, number][]
    text: string
    es?: string
  }[]
}

export type DiagramCard = {
  type: 'diagram'
  key: string
  caption: string
  es?: { caption?: string }
} & (
  | { kind: 'dp-1d'; data: Dp1dData }
  | { kind: 'dp-2d'; data: Dp2dData }
  | { kind: 'frames'; data: FramesData }
)

export type UnitCard = TextCard | QuestionCard | SlotsCard | DrillCard | ApplyCard | DiagramCard

/** units/<subject>/<name>.json: one lesson of Lecciones. */
export interface UnitFile {
  schemaVersion: 1
  /** "<subject>.<name>" */
  id: string
  techniques: string[]
  status: ProblemStatus
  author: string
  notes?: string
  deprecated?: boolean
  cards: UnitCard[]
}

export interface LoadedUnit {
  unit: UnitFile
  /** Path relative to the content root, e.g. units/dp/linear.json */
  file: string
  hash: string
}

export interface LoadedContent {
  taxonomy: TaxonomyFile
  problems: LoadedProblem[]
  drills: LoadedDrills
  courses: CourseFile[]
  units: LoadedUnit[]
}

export interface ContentIssue {
  file: string
  message: string
}
