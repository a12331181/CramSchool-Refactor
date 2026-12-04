const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const read = path => readFileSync(join(__dirname, '..', path), 'utf8')

test('authenticated and access layouts load the same workspace theme via the shared head', () => {
  for (const layout of ['workspace', 'access']) {
    assert.match(read(`views/layouts/${layout}.handlebars`), /\{\{> workspace\/head\b/)
    assert.match(read(`views/layouts/${layout}.handlebars`), /<body class="ws(?:\s|")/)
  }
  const head = read('views/partials/workspace/head.handlebars')
  assert.ok(head.indexOf('bootstrap.min.css') < head.indexOf('/workspace/workspace.css'))
  assert.ok(head.indexOf('/workspace/workspace.css') < head.indexOf('/workspace/pages.css'))
  assert.match(read('public/workspace/workspace.css'), /--nav-bg:\s*#292a2e/)
})

test('latest announcements precede shortcuts and lessons without changing teacher access or escaped content', () => {
  const view = read('views/school/home.handlebars')
  const start = view.indexOf('class="ws-panel ws-home-announcements"')
  const end = view.indexOf('</section>', start)
  assert.ok(start >= 0 && end > start)
  assert.ok(end < view.indexOf('class="ws-shortcuts"'))
  assert.ok(end < view.indexOf('class="ws-today"'))
  const announcements = view.slice(start, end)
  assert.match(announcements, /\{\{#if isAdmin\}\}[^\n]*href="\/admin\/announcements"[^\n]*\{\{\/if\}\}/)
  assert.match(announcements, /\{\{#each announcements\}\}/)
  assert.match(announcements, /\{\{content\}\}/)
  assert.doesNotMatch(announcements, /\{\{\{content\}\}\}/)
  assert.match(announcements, /\{\{else\}\}<p class="ws-empty">/)
})

test('graphite keeps shared desktop/mobile navigation, semantic attendance colors and print rules', () => {
  const css = read('public/workspace/workspace.css')
  const pages = read('public/workspace/pages.css')
  assert.match(css, /\.ws-sidebar \.ws-nav-link\[aria-current="page"\], \.ws-mobile-panel \.ws-nav-link\[aria-current="page"\]/)
  assert.match(pages, /\.att-dashboard \.att-color-present\s*\{\s*background:#527c63/)
  assert.match(pages, /\.att-dashboard \.att-color-excused\s*\{\s*background:#c79c5a/)
  assert.match(pages, /\.att-dashboard \.att-color-unexcused\s*\{\s*background:#a95646/)
  assert.match(pages, /\.ws \.btn-danger, \.ws \.btn-outline-danger\s*\{[\s\S]*?--bs-btn-color:\s*#873e33/)
  assert.match(pages, /@media print\s*\{[\s\S]*?\.ws-sidebar, \.ws-top, [^\n]*display: none !important/)
})
