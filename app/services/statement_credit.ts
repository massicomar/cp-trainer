import type { LicenseId, ProblemLicense } from '#types/content'

/**
 * The credit line under a statement (S, D-133, D-135): who wrote it, where
 * from, and under what license. It never names the problem: the title and the
 * link to it still wait for the end, since a title often names the technique.
 */
export interface StatementCredit {
  /** We wrote the statement ourselves (AtCoder, SPOJ). */
  ownWords: boolean
  /** "Per Austrin, KTH CSC Popup 2005", for a per-problem license (Kattis). */
  by: string | null
  /** The judge, linked to its home page; no link where the license is that link. */
  site: { name: string; url: string | null }
  license: { name: string; url: string }
}

const SITES: Record<string, { name: string; url: string }> = {
  CSES: { name: 'CSES Problem Set', url: 'https://cses.fi/problemset/' },
  Codeforces: { name: 'Codeforces', url: 'https://codeforces.com/' },
  Kattis: { name: 'Kattis', url: 'https://open.kattis.com/' },
  AtCoder: { name: 'AtCoder', url: 'https://atcoder.jp/' },
  SPOJ: { name: 'SPOJ', url: 'https://www.spoj.com/' },
}

/**
 * Codeforces' license asks for "Codeforces" and a link to codeforces.com
 * next to the statement, so its "license" is that link. Our own words are
 * our content's license, CC BY-NC-SA 4.0 (the content repo's LICENSE).
 */
const LICENSES: Record<LicenseId, { name: string; url: string }> = {
  'cc-by-nc-sa-4.0': {
    name: 'CC BY-NC-SA 4.0',
    url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  },
  'cc-by-sa-3.0': { name: 'CC BY-SA 3.0', url: 'https://creativecommons.org/licenses/by-sa/3.0/' },
  'codeforces': { name: 'codeforces.com', url: 'https://codeforces.com/' },
  'own-words': {
    name: 'CC BY-NC-SA 4.0',
    url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  },
}

/**
 * Null when there's nothing to credit yet: a problem synced before the S
 * migration has no license until the next sync.
 */
export function statementCredit(problem: {
  source: string
  license: ProblemLicense | null
}): StatementCredit | null {
  const site = SITES[problem.source]
  const license = problem.license ? LICENSES[problem.license.id] : undefined
  if (!site || !license) return null
  const { author, contest } = problem.license!
  return {
    ownWords: problem.license!.id === 'own-words',
    by: author && contest ? `${author}, ${contest}` : null,
    site: { name: site.name, url: site.url === license.url ? null : site.url },
    license,
  }
}
