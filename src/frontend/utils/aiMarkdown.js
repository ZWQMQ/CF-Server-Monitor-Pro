// 轻量 AI 回复 Markdown 渲染器（不引入外部依赖）。
// 安全约定：先转义所有原始 HTML，只生成白名单标签；链接仅允许 http/https。

const ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

export const escapeAiHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch])

function renderInline(raw) {
  const codeSpans = []
  let text = String(raw ?? '').replace(/`([^`\n]+)`/g, (_, code) => {
    const index = codeSpans.push(`<code>${escapeAiHtml(code)}</code>`) - 1
    return `\u0001INLINE${index}\u0001`
  })
  text = escapeAiHtml(text)
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (match, label, url) => {
    try {
      const parsed = new URL(url.replace(/&amp;/g, '&'))
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return label
    } catch (_) {
      return label
    }
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
  })
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  text = text.replace(/\u0001INLINE(\d+)\u0001/g, (_, index) => codeSpans[Number(index)] || '')
  return text
}

export function renderAiMarkdown(input) {
  let text = String(input ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '')
  if (!text.trim()) return ''
  const codeBlocks = []
  text = text.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const language = String(lang || '').trim().replace(/[^a-zA-Z0-9_+#.-]/g, '')
    const cls = language ? ` class="language-${escapeAiHtml(language)}"` : ''
    const html = `<pre class="ai-md-code"><code${cls}>${escapeAiHtml(code.replace(/\n$/, ''))}</code></pre>`
    const index = codeBlocks.push(html) - 1
    return `\u0000BLOCK${index}\u0000`
  })

  const lines = text.split('\n')
  let html = ''
  let inUl = false
  let inOl = false
  let paragraph = []

  const flushParagraph = () => {
    if (!paragraph.length) return
    html += `<p>${paragraph.map(renderInline).join('<br>')}</p>`
    paragraph = []
  }
  const closeLists = () => {
    flushParagraph()
    if (inUl) { html += '</ul>'; inUl = false }
    if (inOl) { html += '</ol>'; inOl = false }
  }

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '')
    const trimmed = line.trim()
    const blockMatch = trimmed.match(/^\u0000BLOCK(\d+)\u0000$/)
    if (blockMatch) {
      closeLists()
      html += codeBlocks[Number(blockMatch[1])] || ''
      continue
    }
    if (!trimmed) {
      closeLists()
      continue
    }
    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/)
    if (heading) {
      closeLists()
      const level = heading[1].length
      html += `<h${level}>${renderInline(heading[2])}</h${level}>`
      continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeLists()
      html += '<hr>'
      continue
    }
    const quote = trimmed.match(/^>\s?(.*)$/)
    if (quote) {
      closeLists()
      html += `<blockquote>${renderInline(quote[1])}</blockquote>`
      continue
    }
    const ul = trimmed.match(/^[-*+]\s+(.+)$/)
    if (ul) {
      flushParagraph()
      if (inOl) { html += '</ol>'; inOl = false }
      if (!inUl) { html += '<ul>'; inUl = true }
      html += `<li>${renderInline(ul[1])}</li>`
      continue
    }
    const ol = trimmed.match(/^\d+[.)]\s+(.+)$/)
    if (ol) {
      flushParagraph()
      if (inUl) { html += '</ul>'; inUl = false }
      if (!inOl) { html += '<ol>'; inOl = true }
      html += `<li>${renderInline(ol[1])}</li>`
      continue
    }
    if (inUl || inOl) closeLists()
    paragraph.push(line)
  }
  closeLists()
  return html || escapeAiHtml(text)
}
