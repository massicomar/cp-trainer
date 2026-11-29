import { test } from '@japa/runner'
import { lessonPlain, renderLessonInline, renderLessonText } from '#services/lesson_text'

test.group('Lesson text', () => {
  test('paragraphs, lists and code blocks', ({ assert }) => {
    const html = renderLessonText(
      '**Coin change:** the state\nis the sum.\n\n- first\n- second\n\n```\n..*\n.*.\n```\nAfter.'
    )
    assert.equal(
      html,
      '<p><strong>Coin change:</strong> the state is the sum.</p>' +
        '<ul><li>first</li><li>second</li></ul>' +
        '<pre><code>..*\n.*.</code></pre>' +
        '<p>After.</p>'
    )
  })

  test('code spans keep their text, emphasis and $…$ work outside them', ({ assert }) => {
    assert.equal(
      renderLessonInline('`dp[s] *= 2` and *italic* or **bold**'),
      '<code>dp[s] *= 2</code> and <em>italic</em> or <strong>bold</strong>'
    )
    assert.include(renderLessonInline('cost $O(n \\cdot x)$'), 'class="katex"')
    assert.equal(renderLessonInline('`$x$`'), '<code>$x$</code>')
  })

  test('escapes everything else', ({ assert }) => {
    assert.equal(
      renderLessonText('<script>alert(1)</script> & `<b>`'),
      '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; <code>&lt;b&gt;</code></p>'
    )
    assert.equal(renderLessonText(null), '')
  })

  test('a multiplication sign is not italics', ({ assert }) => {
    assert.equal(renderLessonInline('2 * 3 * 4'), '2 * 3 * 4')
  })

  test('lessonPlain: the same line without marks, for a <select> option', ({ assert }) => {
    assert.equal(
      lessonPlain('`dp[s] *= 2` is **the** *rule* for $x$'),
      'dp[s] *= 2 is the rule for x'
    )
    assert.equal(lessonPlain('2 * 3 * 4'), '2 * 3 * 4')
    assert.equal(lessonPlain(null), '')
  })
})
