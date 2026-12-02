import katex from 'katex'

/**
 * `$$…$$` (display) or `$…$` (inline, on one line). `\$` is a literal dollar.
 */
const MATH = /\$\$([\s\S]+?)\$\$|\$((?:\\.|[^$\\\n])+?)\$/g

/**
 * LaTeX the judges use that KaTeX doesn't know. Kattis statements write text
 * inside math with `\mbox{…}`; without this KaTeX paints `\mbox` red.
 */
const MACROS: Record<string, string> = {
  '\\mbox': '\\text{#1}',
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char])
}

/**
 * Content text (statements, explanations, options) as HTML: everything is
 * escaped, and the judge's LaTeX is typeset with KaTeX on the server, so the
 * page needs no JavaScript for math and HTMX swaps arrive already rendered.
 * Bad LaTeX shows as red source text instead of breaking the page. Line
 * breaks are left to CSS (`white-space: pre-line`).
 */
export function renderMathText(
  text: string | null | undefined,
  /** Applied to each escaped run of plain text (lesson Markdown uses it for bold and italic). */
  plain: (html: string) => string = (html) => html
): string {
  if (!text) return ''
  let html = ''
  let last = 0
  for (const match of text.matchAll(MATH)) {
    html += plain(escapeHtml(text.slice(last, match.index).replace(/\\\$/g, '$')))
    const [source, display, inline] = match
    html += katex.renderToString(display ?? inline, {
      displayMode: display !== undefined,
      throwOnError: false,
      output: 'htmlAndMathml',
      // a copy: KaTeX adds to the object it's given when a formula uses \gdef
      macros: { ...MACROS },
    })
    last = match.index + source.length
  }
  return html + plain(escapeHtml(text.slice(last).replace(/\\\$/g, '$')))
}
