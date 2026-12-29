import * as C from './curriculum.mjs'
import { ensure, checkTerm, object } from './planner.mjs'

const origin = 'https://registry.cuhk.edu.cn'
const plain = (text) =>
  C.clean(
    text
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&'),
  )
function pdfUrl(href) {
  let url
  try {
    url = new URL(href, origin)
  } catch {
    return null
  }
  if (url.origin !== origin || url.username || url.password || url.search || url.hash) return null
  if (
    !/^\/sites\/default\/files\/\d{4}-\d\d\/[^/\\]{1,900}\.pdf$/i.test(url.pathname) ||
    /%(?:2f|5c|00|25)/i.test(url.pathname)
  )
    return null
  return url.href
}

// Only extract the known handbook section and download list. Do not build a DOM
// or interpret scripts, images, frames or links to other sites from this HTML.
export function handbook(html) {
  const groups = html.split(/<[^>]{0,180}class=["']list-body-title["'][^>]*>/i)
  const section = groups.find((part) => /^\s*主修课程规定\s*</.test(part))
  ensure(section, '无法找到本科生手册的主修课程规定。')
  const majors = []
  let school = ''
  for (const item of section.matchAll(
    /<h3\b[^>]*>([\s\S]*?)<\/h3>|<a\b[^>]*\shref=["']\/page\/(\d{1,5})["'][^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    if (item[1] !== undefined) {
      school = plain(item[1])
      continue
    }
    const names = plain(item[3]).split(/\s*\/\s*(?=X及)/)
    for (const name of names) {
      if (name && name.length < 70 && !majors.some((m) => m.id === item[2] && m.name === name)) {
        majors.push({ name, school, id: item[2], variant: names.length > 1 ? name : '' })
      }
    }
  }
  ensure(majors.length > 0, '主修目录格式已发生变化。')
  return majors
}

export function published(html) {
  const result = []
  const rows = html.split(/<[^>]{0,180}class=["']list-content["'][^>]*>/i).slice(1)
  for (const row of rows) {
    const href = row.match(/<a\b[^>]*\shref=["']([^"']{1,1200}\.pdf)["']/i)?.[1]
    const title = row.match(/class=["']list-title["'][^>]*>([^<]{1,250})</i)?.[1]
    const url = href && pdfUrl(href)
    if (!url || !title) continue
    const label = plain(title)
    const years = Array.from(label.matchAll(/20\d{2}/g), (m) => Number(m[0]))
    if (!years.length) continue
    const until = /以[后後]|之[后後]|thereafter|onwards?/i.test(label) ? 2099 : Math.max(...years)
    result.push({ label, url, from: Math.min(...years), until })
  }
  return result
}

export function query(input) {
  ensure(
    object(input) && typeof input.major === 'string' && input.major.trim() && input.major.length <= 80,
    '请提供本科专业名称或缩写。',
  )
  const term = checkTerm(input.term)
  const year = input.year
  const studyYear = 2000 + Number(term.slice(0, 2)) - year + 1
  const semester = Number(term[2])
  ensure(
    Number.isInteger(year) && year >= 2000 && studyYear >= 1 && studyYear <= 7 && [1, 2].includes(semester),
    '请提供入学年份和入学后的第一或第二学期。',
  )
  return { major: input.major.trim(), year, term, studyYear, semester, index: (studyYear - 1) * 2 + semester }
}

// Only code combinations, page numbers and choice counts go into the lookup.
// A yearly or joint-campus table requires the student to choose their term.
export function courseFacts(pages) {
  const { patterns, electives } = C.read(pages)
  return patterns.map((p) => ({
    name: p.name,
    terms: Object.values(p.terms).map((t) => {
      const pools = t.pools.map((pool) => ({
        take: pool.take,
        max: pool.max,
        options: pool.options.length || pool.columnOnly ? pool.options : electives,
        ...(pool.exclusive?.length ? { exclusive: pool.exclusive } : {}),
      }))
      return {
        page: t.page,
        groups: t.groups,
        ...(pools.length ? { pools } : {}),
        ...(t.annual ? { annual: true } : {}),
        ...(t.cross ? { cross: true } : {}),
        ...(t.notes.length ? { review: true } : {}),
      }
    }),
  }))
}

export function recommendations(q, major, sources, patterns, sports, warnings = []) {
  const streams = patterns.flatMap((p) => {
    const t = p.terms[q.index - 1]
    if (!t) return []
    const manual = Boolean(t.annual || t.cross)
    const required = [],
      alternatives = []
    for (const group of t.groups) {
      if (group.length === 1 && !manual) required.push(group[0])
      else alternatives.push(group)
    }
    return [
      {
        name: p.name,
        page: t.page,
        required,
        alternatives,
        pools: t.pools ?? [],
        manual,
        review: Boolean(t.review || manual),
      },
    ]
  })
  ensure(streams.length, '修读计划没有该学期的推荐表，请核对原文。')
  return {
    major: major.name,
    year: q.year,
    term: q.term,
    studyYear: q.studyYear,
    semester: q.semester,
    sources,
    streams,
    sports,
    warnings,
    summary: major.name + ' · ' + streams.length + ' 个方向 · ' + sports.length + ' 个体育项目',
  }
}

export function fromPages(input, pages, pePages = []) {
  const q = query(input)
  ensure(
    Array.isArray(pages) &&
      pages.length > 0 &&
      pages.length <= 90 &&
      Array.isArray(pePages) &&
      pePages.length <= 90,
    '请提供 PDF 文字坐标。',
  )
  const sports = q.studyYear === 1 ? C.sports(pePages, q.semester) : []
  return recommendations(
    q,
    { name: q.major },
    [],
    courseFacts(pages),
    sports,
    q.studyYear === 1 && !sports.length ? ['体育课程需另行核对。'] : [],
  )
}

async function download(url, signal) {
  const isPdf = !!pdfUrl(url)
  ensure(isPdf || /^https:\/\/registry\.cuhk\.edu\.cn\/page\/\d{1,5}$/.test(url), '只读取教务处公开页面。')
  const max = isPdf ? 10_000_000 : 1_400_000
  const timed = AbortSignal.any([signal, AbortSignal.timeout(12000)])
  const res = await fetch(url, {
    signal: timed,
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > max) {
    await res.body?.cancel()
    throw Error('教务处文件不可用或过大。')
  }
  const chunks = []
  let total = 0
  for await (const chunk of res.body) {
    total += chunk.length
    ensure(total <= max, '教务处文件超过大小限制。')
    chunks.push(chunk)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

export function createRegistry(facts, { load = download } = {}) {
  const controller = new AbortController()
  const { signal } = controller
  const cache = new Map()
  let busy = false
  const cached = async (url, parse) => {
    const current = cache.get(url)
    if (current && current.expires > Date.now()) return current.value
    signal.throwIfAborted()
    const data = await load(url, signal)
    signal.throwIfAborted()
    const value = await parse(data)
    signal.throwIfAborted()
    if (cache.size >= 32) cache.delete(cache.keys().next().value)
    cache.set(url, { value, expires: Date.now() + 6 * 3600 * 1000 })
    return value
  }
  const html = async (id, parse) => cached(C.page(id), (bytes) => parse(new TextDecoder().decode(bytes)))

  const document = async (id, q, variant, readPdf) => {
    const files = await html(id, published)
    const file = C.choose(
      files.filter((f) => !variant || f.label.startsWith(variant)),
      q.year,
    )
    const parseFile = async (bytes) => {
      ensure(new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-', '教务处返回的文件不是 PDF。')
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const hash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
      const verified = facts[hash]
      if (verified && verified.id === id) return verified.data
      ensure(typeof readPdf === 'function', '官网 PDF 未收录或已更新，请使用 PDF 适配器重新解析原文。')
      const pages = await readPdf(bytes, signal)
      signal.throwIfAborted()
      ensure(Array.isArray(pages) && pages.length > 0 && pages.length <= 90, '修读计划页数异常。')
      return id === '367' ? [C.sports(pages, 1), C.sports(pages, 2)] : courseFacts(pages)
    }
    // A host-supplied PDF reader is local to that request. Keep its result
    // outside the shared cache, even when the document is public.
    const data = readPdf ? await parseFile(await load(file.url, signal)) : await cached(file.url, parseFile)
    signal.throwIfAborted()
    return { url: file.url, data }
  }

  return {
    async majors() {
      signal.throwIfAborted()
      ensure(!busy, '修读计划读取中，请稍后再试。')
      busy = true
      try {
        return structuredClone(await html(22, handbook))
      } finally {
        busy = false
      }
    },
    async study(input, { readPdf } = {}) {
      signal.throwIfAborted()
      ensure(!busy, '修读计划读取中，请稍后再试。')
      const q = query(input)
      busy = true
      try {
        const list = await html(22, handbook)
        const major = C.findMajor(list, q.major)
        ensure(major, '本科生手册中没有找到该专业，请输入完整专业名称。')
        const plan = await document(major.id, q, major.variant, readPdf)
        const sources = [plan.url],
          warnings = []
        let sports = []
        if (q.studyYear === 1) {
          try {
            const pe = await document('367', q, '', readPdf)
            sources.push(pe.url)
            sports = pe.data[q.semester - 1]
            if (!sports.length && q.year < 2025) {
              const code = 'PED100' + q.semester
              sports = [{ key: code, name: q.semester === 1 ? '体育' : '适能与健康', codes: [code] }]
            }
          } catch {
            signal.throwIfAborted()
          }
          if (!sports.length) warnings.push('体育课程需另行核对。')
        }
        return structuredClone(recommendations(q, major, sources, plan.data, sports, warnings))
      } finally {
        busy = false
      }
    },
    dispose() {
      controller.abort()
      cache.clear()
    },
  }
}
