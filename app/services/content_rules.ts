import type { LicenseId, ProblemFile, ProblemLicense } from '#types/content'

/**
 * Authoring rules that content CI checks but `content:sync` doesn't need:
 * the sources table (errors) and the "statement names the technique" lint (a
 * warning). The contribute page runs them so authors see problems before
 * opening a PR.
 *
 * Copied from cp-trainer-content/scripts/validate.ts. Keep the two in sync;
 * CI is the one that decides.
 */

export interface Source {
  hosts: string[]
  /** What its statements can be copied under; `own-words` is always allowed too. */
  licenses: LicenseId[]
  /** The license is on each problem's page, so it names the author and the contest. */
  perProblem?: true
}

/**
 * The sources table (D-133, plan §14): each judge's hosts, and the licenses
 * its statements can be copied under. AtCoder and SPOJ allow only our own
 * words, since their terms give no permission to reproduce or translate.
 */
export const SOURCES: Record<string, Source> = {
  CSES: { hosts: ['cses.fi'], licenses: ['cc-by-nc-sa-4.0'] },
  Codeforces: { hosts: ['codeforces.com'], licenses: ['codeforces'] },
  Kattis: { hosts: ['open.kattis.com'], licenses: ['cc-by-sa-3.0'], perProblem: true },
  AtCoder: { hosts: ['atcoder.jp'], licenses: [] },
  SPOJ: { hosts: ['www.spoj.com', 'spoj.com'], licenses: [] },
}

/** Whether a judge's statements may be copied at all (not for AtCoder and SPOJ). */
export function copyAllowed(source: string) {
  return (SOURCES[source]?.licenses.length ?? 0) > 0
}

/**
 * What a new problem from this judge starts with: the license its statements
 * are copied under, or our own words where they can't be. A Kattis license
 * still needs its author and contest.
 */
export function defaultLicense(source: string): ProblemLicense {
  return { id: SOURCES[source]?.licenses[0] ?? 'own-words' }
}

/**
 * validate.ts check 6: the source is in the table, the URL is on one of its
 * hosts, and the license is one it allows. Empty fields are left to the
 * schema check.
 */
export function sourceErrors(problem: Pick<ProblemFile, 'source' | 'url' | 'license'>): string[] {
  const errors: string[] = []
  const source = SOURCES[problem.source]
  if (!source) return problem.source ? [`source ${problem.source} isn't in the sources table`] : []
  if (problem.url) {
    let host: string | null = null
    try {
      host = new URL(problem.url).host
    } catch {
      // the schema check reports a malformed URL
    }
    if (host && !source.hosts.includes(host)) {
      errors.push(
        `url: ${host} isn't one of ${problem.source}'s hosts (${source.hosts.join(', ')})`
      )
    }
  }
  const license = problem.license
  if (!license?.id) return errors
  const allowed: string[] = ['own-words', ...source.licenses]
  if (!allowed.includes(license.id)) {
    errors.push(
      source.licenses.length
        ? `license: ${problem.source} allows ${allowed.join(' or ')}, not ${license.id}`
        : `license: ${problem.source}'s statements can't be copied, so write it in your own words (own-words)`
    )
  }
  const credited = source.perProblem === true && license.id !== 'own-words'
  if (credited && (!license.author || !license.contest)) {
    errors.push(
      `license: a ${problem.source} license is per problem, so it needs the author and the contest from the problem's page`
    )
  }
  if (!credited && (license.author || license.contest)) {
    errors.push('license: author and contest are only for per-problem licenses (Kattis)')
  }
  return errors
}

export const LEAK_WORDS = [
  'dynamic programming',
  'dp',
  'memoiz',
  'knapsack',
  'bitmask',
  'digit dp',
  'bfs',
  'dfs',
  'breadth-first',
  'depth-first',
  'dijkstra',
  'bellman',
  'floyd',
  'kruskal',
  'prim',
  'spanning tree',
  'topological',
  'union-find',
  'union find',
  'disjoint set',
  'dsu',
  'lca',
  'strongly connected',
  'scc',
  '2-sat',
  'max flow',
  'maximum flow',
  'min cut',
  'bipartite matching',
  'convex hull',
  'rotating calipers',
  'cross product',
  'shoelace',
  "pick's theorem",
  'sweep line',
  'line sweep',
  'sieve',
  'totient',
  'euler phi',
  'chinese remainder',
  'crt',
  'modular inverse',
  'fermat',
  'miller',
  'pollard',
  'inclusion-exclusion',
  'inclusion exclusion',
  'möbius',
  'mobius',
  'extended euclid',
  'binary search',
  'ternary search',
  'divide and conquer',
  'divide & conquer',
  'meet in the middle',
  'two pointers',
  'sliding window',
  'merge sort',
  'segment tree',
  'fenwick',
  'binary indexed',
  'bit tree',
  'lazy propagation',
  'sparse table',
  'prefix sum',
  'persistent',
  "mo's algorithm",
  'greedy',
]

/**
 * Checked in the Spanish statement (es.summary) too, with the English list
 * (D-116).
 */
export const LEAK_WORDS_ES = [
  'programación dinámica',
  'mochila',
  'búsqueda binaria',
  'búsqueda ternaria',
  'divide y vencerás',
  'árbol de segmentos',
  'criba',
  'dos punteros',
  'ventana deslizante',
  'suma de prefijos',
  'sumas de prefijos',
  'árbol generador',
  'orden topológico',
  'voraz',
]

/**
 * Technique words found in a summary, as whole words (same matching as CI).
 * `spanish` checks es.summary: the English words plus the Spanish ones.
 */
export function leakedWords(summary: string, spanish = false): string[] {
  const text = summary.toLowerCase()
  const words = spanish ? [...LEAK_WORDS, ...LEAK_WORDS_ES] : LEAK_WORDS
  return words.filter((word) => {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(text)
  })
}
