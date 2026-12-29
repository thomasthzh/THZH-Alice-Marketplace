import * as P from './plan.mjs'
import { ensure, object, checkTerm, parsePlan } from './planner.mjs'

// The source of truth is My Class Schedule. Cart entries, OK to Add, and
// validation failures are not enrollment events. Retain no names or grades.
const clean = (value) => P.clean(value).replace(/\s+/g, ' ')
const canonical = (v) => P.up(v).replace(/[\s-]/g, '')
const mainSection = (v) => /^(?:L(?!AB)|LEC|S|D|G|A)?\d{1,3}[A-Z]?$/i.test(v)
const sectionRe = /^(?:[A-Z]{1,4}\d{1,3}[A-Z]?|[A-Z]{1,2}|\d{1,3}[A-Z]?)$/
const label = {
  enrolled: /^(?:enrolled|registered|已注册|已註冊|已选|已选上|已选课|已选修|已登记|已修读|已修讀|已選課|已加选)$/i,
  wait: /^(?:wait|wait[ -]?list(?:ed)?|on (?:the )?wait[ -]?list|waiting list|(?:已|已加入|在)?(?:候补|候補|等候)(?:中|列表|名单|名單|清单|清單)?)(?:\s*(?:[#:：]\s*)?\d{1,4})?$/i,
  pending: /^(?:pending|applied|pending approval|application pending|申请中|已申请|已提交申请|审批中|待审批|审核中|待审核)$/i,
  dropped: /^(?:dropped|withdrawn|已退选|已退選|已退课|已退課|已退修|已撤课)$/i,
  missing: /^(?:missing|not enrolled|not registered|未选上|未注册|未选|未选中|未抢上|没抢上|待补选|待补加)$/i,
}

export function enrollmentStatus(value) {
  const text = clean(value)
  return Object.keys(label).find((k) => label[k].test(text)) || 'unknown'
}

function rowOf(raw) {
  ensure(object(raw) && typeof raw.code === 'string', '正式课表有无法识别的课程。')
  const code = canonical(raw.code)
  ensure(P.codeRe.test(code) && !P.errors(P.normal({ code })).length, '正式课表中有无效课程代码。')
  const section = P.up(raw.section).replace(/-(LEC|TUT|LAB|PRA|SEM|DIS)$/, '')
  const nbr = P.num(raw.nbr)
  ensure(!section || sectionRe.test(section), '正式课表班次无法识别。')
  ensure(!nbr || /^[1-9]\d{0,4}$/.test(nbr), '正式课表数字班号无法识别。')
  const status = enrollmentStatus(raw.status)
  return { code, section, nbr, status }
}

function target(plan) {
  ensure(object(plan) && Array.isArray(plan.items) && plan.items.length > 0 && plan.items.length <= 40,
    '先导入本学期 1–40 门预选课。')
  const term = checkTerm(plan.term)
  const parsed = parsePlan({ term, career: plan.career ?? 'UG', items: plan.items })
  ensure(!parsed.duplicates && parsed.items.length === plan.items.length, '请先合并预选课表里的重复课程。')
  return parsed
}

export function rosterSnapshot(data) {
  ensure(object(data) && data.complete === true && !data.partial && !data.incomplete &&
    Array.isArray(data.rows) && data.rows.length <= 240, '正式课表不完整。请切换到列表查看，展开全部课程及候补后重读。')
  const term = checkTerm(data.term)
  const career = P.career(data.career)
  ensure(career, '未识别正式课表的课程层次，请在 SIS 核对。')
  ensure(data.rows.length || data.empty === true, '没有读到课程。未将空白页视为全部落选。')
  ensure(!data.rows.length || !data.empty, '正式课表同时包含课程和空课表标记。')
  const rows = data.rows.map(rowOf)
  const ids = new Map()
  for (const row of rows) {
    if (!row.nbr) continue
    ensure(!ids.has(row.nbr) || ids.get(row.nbr) === row.code, '正式课表有矛盾的班号。')
    ids.set(row.nbr, row.code)
  }
  return { term, career, rows, complete: true, empty: !rows.length }
}

// One course can have a lecture, multiple meetings, a tutorial and a past
// withdrawal. Any positive registration protects the whole course, even if
// the registered lecture differs from the desired one.
export function compareLateAdd({ plan: raw, roster: data, pending = [] } = {}) {
  const plan = target(raw)
  const roster = rosterSnapshot(data)
  ensure(plan.term === roster.term && plan.career === roster.career, '预选清单和正式课表的学期或课程层次不同。')
  ensure(Array.isArray(pending) && pending.length <= 40 &&
    pending.every((c) => typeof c === 'string' && c && plan.items.some((o) => o.code === c)),
    '申请标记与当前课表不符。')
  const group = new Map()
  for (const row of roster.rows) {
    if (!group.has(row.code)) group.set(row.code, [])
    group.get(row.code).push(row)
  }
  const counts = { enrolled: 0, wait: 0, pending: 0, missing: 0, dropped: 0, review: 0 }
  const rows = plan.items.map((item, index) => {
    const found = group.get(item.code) || []
    const active = found.filter((r) => r.status === 'enrolled')
    const sections = [...new Set(active.map((r) => r.section).filter(mainSection))]
    const different = !!(item.section && sections.length && !sections.includes(item.section))
    let status, detail
    if (!item.code) {
      status = 'review'
      detail = '只有班号，无法排除已选其他班。请补充课程代码。'
    } else if (active.length) {
      status = 'enrolled'
      detail = different ? '原计划 ' + item.section + '，已选 ' + sections.join(' / ') + '，保留现有班次。' :
        '正式课表已包含该课' + (sections.length ? ' ' + sections.join(' / ') : '') + '。'
    } else if (found.some((r) => r.status === 'wait')) {
      status = 'wait'
      detail = '已在等候列表，保留原排位。'
    } else if (pending.includes(item.code) || found.some((r) => r.status === 'pending')) {
      status = 'pending'
      detail = pending.includes(item.code) ? '已在本机标记申请中，等待学院处理。' : '已有加课申请，等待学院处理。'
    } else if (found.some((r) => r.status === 'unknown') ||
      (item.nbr && roster.rows.some((r) => r.nbr === item.nbr && r.code !== item.code))) {
      status = 'review'
      detail = '正式课表状态或班号有疑问，已跳过。'
    } else if (!item.section && !item.nbr) {
      status = 'review'
      detail = '请先指定要补加的讲课班或数字班号。'
    } else if (found.some((r) => r.status === 'dropped')) {
      status = 'dropped'
      detail = '有退选记录。需要重选时可单独勾选。'
    } else {
      status = 'missing'
      detail = '正式课表里没有这门课。'
    }
    counts[status]++
    return { index, item, status, detail, different, sections,
      selectable: status === 'missing' || status === 'dropped', checked: status === 'missing' }
  })
  return { term: plan.term, career: plan.career, counts, rows,
    missing: rows.filter((r) => r.checked).map((r) => ({ ...r.item })) }
}

export function selectedLateAdd(comparison, codes) {
  ensure(Array.isArray(codes) && codes.length && codes.length <= 40 && new Set(codes).size === codes.length,
    '请勾选不重复的待补课程。')
  const allowed = comparison.rows.filter((r) => r.selectable && codes.includes(r.item.code))
  ensure(allowed.length === codes.length, '课表已变化，或包含已选、候补、申请中及待核对课程。请重新核对。')
  return allowed.map((r) => ({ ...r.item }))
}

const titleRe = /^([A-Z]{2,6})[ \t-]*(\d{3,5}[A-Z]{0,2})(?=$|[ \t,|，:：\-–—(])/i
const termLine = /20\d{2}\s*[-/至]\s*(?:20)?\d{2}.*(?:学期|暑期|term|summer|semester)|^(?:学期(?:代码)?|TERM|STRM)\s*[:= ]?\s*\d{4}\b/i
const courseParts = (s) => s.split(/[\t,|，]+/).map(clean).filter(Boolean)

// Manual input is for an explicitly confirmed complete list only. Never infer
// an all-missing class list from blank, partial, cart or validation text.
export function parseRoster({ text, term, career = 'UG' } = {}) {
  const targetTerm = checkTerm(term)
  const level = P.career(career)
  ensure(level && typeof text === 'string' && text.trim() && text.length <= 100000,
    '请粘贴完整的 SIS 列表或每行一门已选课程。')
  ensure(!/shopping cart|购物车|購物車|ok to add|validation (?:results|report)|验证(?:结果|通过|报告)|未通过|选课条件|enrollment requisites|待处理|模拟课表|预选课表|已加车|选课确认页/i.test(text),
    '请使用「我的课程表」列表，购物车或验证报告不能证明已选上。')
  const lines = text.normalize('NFKC').replace(/[‐‑‒–—−]/g, '-').replace(/\u200b/g, '').replace(/學/g, '学').replace(/\r/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean)
  ensure(!lines.some((s) => /下一页|下一頁|\bnext page\b|仅显示部分|未完全加载/i.test(s)), '课表尚未显示完整，请展开全部课程后重试。')
  const block = lines.some((l) => /^(?:status|状态|狀態)\s*(?:\t|学分|units|$)/i.test(l)) ||
    lines.some((l) => /^(?:class nbr|课程号码|我的课程表|my class schedule)/i.test(l))
  const rows = []
  let cur, expectStatus = false
  for (const line of lines) {
    if (termLine.test(line)) {
      ensure(P.term(line.split(/[|\t]/)[0]) === targetTerm, '粘贴内容的学期与目标学期不同。')
      const levels = [...line.matchAll(/\b(?:UG|UGCU|UGRD|Undergraduate|TPG|RPG|Taught Postgraduate|Research Postgraduate)\b|本科生?|授课[型式]研究生|研究型研究生/gi)].map((m) => P.career(m[0]))
      ensure(levels.every((c) => c === level), '粘贴内容的课程层次不同。')
      continue
    }
    if (P.career(line)) {
      ensure(P.career(line) === level, '粘贴内容的课程层次不同。')
      continue
    }
    if (/^(?:课程代码|课号|course(?: code)?)[\t,|，]/i.test(line)) continue
    if (/^(?:我的课程表|my class schedule)$/i.test(line)) continue
    if (/^(?:状态|狀態|status)(?:\s|$)/i.test(line) && cur) {
      expectStatus = true
      continue
    }
    if (expectStatus) {
      ensure(cur && cur.status === '' && enrollmentStatus(courseParts(line)[0]) !== 'unknown',
        '课表里有无法识别的注册状态。请只粘贴课程代码及已选、候补、已退选或申请中状态。')
      cur.status = enrollmentStatus(courseParts(line)[0])
      expectStatus = false
      continue
    }
    if (block && cur && /^\d{1,5}\s/.test(line)) {
      const [nbr, section] = line.split(/\s+/)
      if (!cur.section && mainSection(section)) Object.assign(cur, { nbr, section })
      continue
    }
    const match = titleRe.exec(line)
    if (!match) {
      if (!block) throw Error('有行无法识别。请每行填写一门课程，例如「课程代码 L01 已选」。')
      if (/^(?:[A-Z]{2,8}[\s-]*\d{3,}|[A-Z]{2,6}\s+\d)/.test(line) ||
          /(?:[0-9]+\s*-\s*[0-9]+\s*(?:of|\/)\s*[0-9]+|显示部分|下一页|next page)/i.test(line))
        throw Error('列表可能不完整，请展开全部课程后重试。')
      continue
    }
    const code = canonical(match[1] + match[2])
    if (block && /^(?:TERM|CLASS|ROOM|BLDG|YEAR|PAGE|DAY|WEEK|ID|STAFF)$/.test(P.up(match[1]))) continue
    let tail = line.slice(match[0].length).replace(/^[\s,|，:：\-–—]+/, '')
    const sec = /^(L\d{1,3}[A-Z]?|[A-Z]{1,3}\d{1,3}|\d{1,3}[A-Z]?)(?:-LEC)?(?=$|[\s,|，(])/i.exec(tail)
    if (sec) tail = tail.slice(sec[0].length).replace(/^[\s,|，]+/, '')
    const number = /^\((\d{1,5})\)/.exec(tail)
    if (number) tail = tail.slice(number[0].length).replace(/^[\s,|，]+/, '')
    const state = enrollmentStatus(tail)
    if (block && /(?:^|[\t,|， ])(?:[A-Z]{2,6})\s*\d{3,5}[A-Z]{0,2}(?:$|[\t,|， ])/i.test(tail))
      throw Error('同一行包含多个课号，请每行只粘贴一门。')
    if (!block && tail && state === 'unknown') throw Error('某门课的状态或班次未识别。请每行只写一门已选课程或明确状态。')
    cur = { code, section: sec?.[1] || '', nbr: number?.[1] || '',
      status: state !== 'unknown' ? state : block ? '' : 'enrolled' }
    rows.push(cur)
  }
  ensure(rows.length && !expectStatus && rows.every((r) => r.status), '未能逐门识别正式课表，请改用简明课号清单。')
  return rosterSnapshot({ term: targetTerm, career: level, complete: true, rows })
}
