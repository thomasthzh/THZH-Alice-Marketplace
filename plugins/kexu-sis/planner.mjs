import * as T from './teachers.mjs'
import * as P from './plan.mjs'
import * as S from './schedule.mjs'

// Validate at both public entry points (Cordis and HTTP). Rebuild from known
// fields, so contact details, browser state and untrusted extra fields are never
// copied to results, metrics or the UI manifest.
export function ensure(condition, message) {
  if (!condition) throw new Error(message)
}
export const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const section = /^[A-Z0-9]{1,8}$/
const number = /^[1-9]\d{0,4}$/
const string = (v, size = 80) => {
  ensure(typeof v === 'string' && v.length <= size, '字段缺失或过长。')
  return v.trim()
}
const bool = (v, name) => {
  ensure(v === undefined || typeof v === 'boolean', name + ' 必须是布尔值。')
  return v === true
}
const integer = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi
const list = (v, limit, name) => {
  ensure(Array.isArray(v) && v.length <= limit, name + ' 数量或格式有误。')
  return v
}
export function checkTerm(raw) {
  const term = P.term(string(raw))
  ensure(term, '请提供有效学期，如 2620 或 2026-27 第二学期。')
  return term
}

export function parsePlan(input) {
  const args = typeof input === 'string' ? { text: input } : input
  ensure(object(args), '请提供课表文字或 JSON。')
  const structured = 'items' in args
  ensure(structured !== 'text' in args, 'text 和 items 请只提供一种。')
  const source = structured ? JSON.stringify(list(args.items, 150, '课表')) : string(args.text, 64000)
  const result = P.parse(source, structured || /^\s*[\[{]/.test(source) ? 'json' : 'text')
  const term = args.term ? checkTerm(args.term) : result.term
  const career = args.career ? P.career(string(args.career)) : result.career || 'UG'
  ensure(career && (!result.career || result.career === career), '课程层次不一致或无法识别。')
  ensure(!result.term || result.term === term, '课表与目标学期不一致。')
  const issues = [...new Set([...result.issues, ...P.check(result.items)])]
  ensure(!issues.length, issues.slice(0, 3).join('；'))
  return {
    term,
    career,
    items: result.items,
    review: result.review,
    duplicates: result.dupes,
    summary: [
      P.termName(term) || '未指定学期',
      result.items.length + ' 门',
      result.review.length ? '需核对' : '',
    ]
      .filter(Boolean)
      .join(' · '),
  }
}

export function preferences(input = {}) {
  ensure(object(input), '排课偏好应为对象。')
  const keys = ['early', 'late', 'weekend', 'friday', 'days', 'blocks', 'pref']
  ensure(
    Object.keys(input).every((k) => keys.includes(k)),
    '有无法识别的排课条件，请检查 filters。',
  )
  const pref = input.pref ?? 'compact'
  ensure(['compact', 'few', 'sleep', 'balanced'].includes(pref), '排序方式无法识别。')
  const days = new Set(list(input.days ?? [], 7, '禁排日'))
  if (bool(input.friday, 'friday')) days.add(4)
  ensure(
    [...days].every((d) => integer(d, 0, 6)),
    '星期应在 0（周一）至 6（周日）之间。',
  )
  const blocks = list(input.blocks ?? [], 24, '禁排时段').map((b) => {
    ensure(
      object(b) &&
        integer(b.day, -1, 6) &&
        integer(b.start, 0, 1439) &&
        integer(b.end, 1, 1440) &&
        b.start < b.end,
      '禁排时段应使用分钟数，结束时间须晚于开始时间。',
    )
    return { day: b.day, start: b.start, end: b.end }
  })
  return {
    early: bool(input.early, 'early'),
    late: bool(input.late, 'late'),
    weekend: bool(input.weekend, 'weekend'),
    days: [...days],
    blocks,
    pref,
  }
}

function catalogue(term, records, locks) {
  const codes = new Set(),
    numbers = new Set()
  const pinned = {}
  let total = 0
  ensure(object(locks), '固定班次格式有误。')
  const clean = list(records, 30, '课程').map((record) => {
    ensure(object(record) && S.codeRe.test(string(record.code, 13)), '课程代码格式有误。')
    const code = record.code
    ensure(code === code.trim() && !codes.has(code), '同一门课只能排一次。')
    codes.add(code)
    ensure(!record.term || checkTerm(record.term) === term, code + ' 与目标学期不一致。')
    ensure(!record.partial, code + ' 班次目录不完整。')
    const sections = new Set()
    const rows = list(record.rows, 500, code + ' 班次').map((r) => {
      ensure(++total <= 900, '一次最多核对 900 个班次。')
      ensure(object(r) && (r.code === undefined || r.code === code), code + ' 中混入其他课程。')
      const item = P.normal({ code, section: r.section, nbr: r.nbr })
      ensure(
        number.test(item.nbr) && section.test(item.section) && !P.errors(item).length,
        code + ' 的班次或班号有误。',
      )
      ensure(!numbers.has(item.nbr) && !sections.has(item.section), code + ' 的班号或班次重复。')
      numbers.add(item.nbr)
      sections.add(item.section)
      const meetings = list(r.meetings ?? [], 16, '上课时间').map((m) => {
        ensure(object(m), code + ' 的上课时间有误。')
        return {
          time: string(m.time, 120),
          period: string(m.period ?? '', 120),
          teacher: string(m.teacher ?? m.instructor ?? '', 512),
        }
      })
      const row = {
        code,
        section: item.section,
        nbr: item.nbr,
        kind: string(r.kind ?? '', 32),
        teacher: string(r.teacher ?? r.instructor ?? '', 512),
        status: string(r.status ?? '', 32),
        selectable: r.selectable === undefined || bool(r.selectable, 'selectable'),
        meetings,
      }
      ensure(S.slots(row).length <= 24, '单班上课时段过多。')
      return row
    })
    const byId = new Map(rows.map((r) => [r.nbr, S.kind(r)]))
    const links = {}
    ensure(record.links === undefined || object(record.links), code + ' 的关联班格式有误。')
    for (const [id, entry] of Object.entries(record.links ?? {})) {
      ensure(byId.get(id) === 'main' && object(entry), code + ' 的关联班缺少对应主班。')
      if (entry.blocked) {
        links[id] = { blocked: '关联班待核对' }
        continue
      }
      const mapped = {}
      for (const type of ['tut', 'lab']) {
        const ids = list(entry[type], 200, '关联班').map((v) => string(v, 5))
        ensure(
          ids.every((n) => byId.get(n) === type),
          code + ' 的关联班号或类别不符。',
        )
        mapped[type] = [...new Set(ids)]
      }
      links[id] = mapped
    }
    if (Object.hasOwn(locks, code)) {
      ensure(object(locks[code]), code + ' 固定班次格式有误。')
      pinned[code] = {}
      for (const [type, id] of Object.entries(locks[code])) {
        if (T.teacherKeys.includes(type)) {
          if (id === '') continue
          ensure(typeof id === 'string' && id.length <= 132 && T.nameOf(id), code + ' 请指定一位明确的老师。')
          pinned[code][type] = T.nameOf(id)
          continue
        }
        ensure(T.components.includes(type), '无法识别固定班次类型。')
        if (id === '') continue
        ensure(
          typeof id === 'string' && rows.some((r) => r.section === id && S.kind(r) === type),
          code + ' 固定班次不存在。',
        )
        pinned[code][type] = id
      }
    }
    return { code, term, rows, links }
  })
  ensure(clean.length > 0, '至少需要一门课程。')
  ensure(
    Object.keys(locks).every((code) => codes.has(code)),
    '固定班次对应的课程未选中。',
  )
  return { records: clean, locks: pinned }
}

export function prepareSchedule(input) {
  ensure(object(input), '请提供一个学期的开课目录。')
  const term = checkTerm(input.term)
  const filters = preferences(input.filters)
  const { records, locks } = catalogue(term, input.records, input.locks ?? {})
  const keep = input.keep ?? 6
  ensure(integer(keep, 1, 10), '保留方案数应为 1–10。')
  return { term, records, filters, locks, keep }
}

export function schedule(input) {
  return solvePrepared(prepareSchedule(input))
}

export function solvePrepared({ term, records, filters, locks, keep }) {
  const result = S.solve(records, filters, locks, { keep, budget: 18000, opsLimit: 480000 })
  const plans = result.plans.map((plan) => {
    ensure(plan.choices.length === records.length && S.verify(plan, filters, locks), '课表复核失败，未导出。')
    const items = plan.choices.map((o) => o.item)
    ensure(!P.check(items).length, '班号复核失败，未导出。')
    return {
      term,
      career: 'UG',
      items,
      days: plan.count,
      first: S.hm(plan.earliest),
      last: S.hm(plan.latest),
      times: plan.choices
        .flatMap((o) =>
          o.times.map(({ code, section, day, start, end, period }) => ({
            code,
            section,
            day,
            start,
            end,
            period,
          })),
        )
        .sort((a, b) => a.day - b.day || a.start - b.start),
    }
  })
  const summary = plans.length
    ? [records.length + ' 门', plans.length + ' 个方案', result.truncated ? '搜索未穷尽' : '']
        .filter(Boolean)
        .join(' · ')
    : result.errors[0]
  return {
    term,
    filters,
    summary,
    plans,
    errors: result.errors,
    blocks: result.blocks,
    truncated: Boolean(result.truncated),
  }
}

// Match ONLY against a supplied cart snapshot. No writes or implicit course swaps.
export function compareCart(input) {
  ensure(object(input), '请提供课表和购物车快照。')
  const plan = parsePlan(input.plan)
  ensure(plan.term && checkTerm(input.term) === plan.term, '购物车与计划学期必须相同。')
  ensure(
    input.career === undefined ? plan.career === 'UG' : P.career(input.career) === plan.career,
    '课程层次不一致。',
  )
  const cart = list(input.cart, 100, '购物车').map((row) => {
    ensure(object(row), '购物车班次格式有误。')
    // Cart observations can show a whole teaching team or TBA. These are
    // evidence, not user-supplied instructor locks.
    const value = P.normal({ ...row, teacher: '', tutTeacher: '', labTeacher: '' })
    ensure(value.code && value.section && value.nbr && !P.errors(value).length, '购物车有未识别班次。')
    for (const key of T.teacherKeys) value[key] = string(row[key] ?? '', 512)
    return value
  })
  const existing = [],
    pending = [],
    review = []
  for (const item of plan.items) {
    const found = cart.filter((x) => item.code === x.code || item.nbr === x.nbr)
    if (!found.length) {
      if (item.code && (item.section || item.nbr)) pending.push(item)
      else review.push(item)
      continue
    }
    if (
      found.length === 1 &&
      (item.section || item.nbr) &&
      ['code', 'section', 'nbr', 'tut', 'lab'].every((k) => !item[k] || item[k] === found[0][k]) &&
      T.teacherKeys.every((k) => !item[k] || T.teaches({ teacher: found[0][k] }, item[k])) &&
      found[0].wait === item.wait
    )
      existing.push(item)
    else review.push(item)
  }
  return {
    term: plan.term,
    career: plan.career,
    existing,
    pending,
    review,
    summary:
      '已有 ' + existing.length + ' 门 · 待加入 ' + pending.length + ' 门 · 待核对 ' + review.length + ' 门',
  }
}
