import { escapeHtml, renderMathText } from '#services/math_text'

/**
 * Lesson texts (units/*.json) as HTML. They use a small Markdown subset
 * (unit.schema.json): paragraphs, - lists, ``` code blocks, **bold**,
 * *italic*, `code`, plus $…$ for KaTeX. Everything else is escaped.
 */
export function renderLessonText(text: string | null | undefined): string {
  if (!text) return ''
  const out: string[] = []
  let paragraph: string[] = []
  let list: string[] | null = null
  let code: string[] | null = null

  const flushParagraph = () => {
    if (paragraph.length) out.push(`<p>${renderLessonInline(paragraph.join(' '))}</p>`)
    paragraph = []
  }
  const flushList = () => {
    if (list)
      out.push(`<ul>${list.map((item) => `<li>${renderLessonInline(item)}</li>`).join('')}</ul>`)
    list = null
  }

  for (const line of text.split('\n')) {
    if (code) {
      if (line.trimEnd() === '```') {
        out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
        code = null
      } else {
        code.push(line)
      }
      continue
    }
    if (line.startsWith('```')) {
      flushParagraph()
      flushList()
      code = []
      continue
    }
    if (line.startsWith('- ')) {
      flushParagraph()
      ;(list ??= []).push(line.slice(2))
      continue
    }
    if (!line.trim()) {
      flushParagraph()
      flushList()
      continue
    }
    flushList()
    paragraph.push(line.trim())
  }
  // An unclosed code block still shows.
  if (code) out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
  flushParagraph()
  flushList()
  return out.join('')
}

/**
 * One line of lesson Markdown (an option, a list item): `code`, **bold**,
 * *italic* and $…$. Code spans are left exactly as written.
 */
export function renderLessonInline(text: string | null | undefined): string {
  if (!text) return ''
  return text
    .split(/(`[^`\n]+`)/)
    .map((part, i) =>
      i % 2 === 1 ? `<code>${escapeHtml(part.slice(1, -1))}</code>` : renderMathText(part, emphasis)
    )
    .join('')
}

function emphasis(html: string) {
  return html
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>')
}

/**
 * One line of lesson Markdown as plain text, for where HTML can't go (a
 * <select> option): the marks are dropped and math stays as written.
 */
export function lessonPlain(text: string | null | undefined): string {
  if (!text) return ''
  return text
    .split(/(`[^`\n]+`)/)
    .map((part, i) =>
      i % 2 === 1
        ? part.slice(1, -1)
        : part
            .replace(/\*\*([^*]+)\*\*/g, '$1')
            .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1$2')
            .replace(/\$([^$\n]+)\$/g, '$1')
    )
    .join('')
}
