import { selectCourses } from './choices.mjs'
import { ensure, preferences } from './planner.mjs'
import { codeRe } from './schedule.mjs'
import { query } from './registry.mjs'

// A complete Armory card can be copied as plain text. Nothing polls or reads
// the system clipboard. Lost rows and partially copied cards must fail closed.
function simpleFilters(f) {
  return !f.late && !f.weekend && !f.blocks.length && f.days.every((d) => d === 4) && f.pref === 'compact'
}
export function parseSelection(text) {
  const message = '请完整复制「本学期清单」，包含学期、专业、所有课程和条件。'
  ensure(typeof text === 'string' && text.length <= 4096, message)
  const value = text.replace(/\s+/g, ' ').trim()
  const header =
    /课序清单\s*(\d{2}(?:10|20))\s*·\s*(20\d\d)\s*级\s*·\s*(\d{1,2})\s*门\s*专业\s*([^<>]{1,80}?)\s*(?=课号)/gu
  const headers = [...value.matchAll(header)]
  ensure(headers.length === 1, message)
  const match = headers[0]
  const [, term, entry, total, major] = match
  const year = Number(entry)
  query({ term, year, major })
  ensure(Number(total) > 0 && Number(total) <= 30, message)
  const body = value.slice(match.index + match[0].length)
  const end = body.match(/条件\s*(10 点后|允许早课)\s*·\s*(周五休息|允许周五)/)
  ensure(end, message)
  const rows = body
    .slice(0, end.index)
    .trim()
    .split(/课号\s*(\d{2})\s*/)
  ensure(rows[0] === '' && rows.length === 1 + 2 * Math.ceil(Number(total) / 3), message)
  const codes = []
  for (let i = 1; i < rows.length; i += 2) {
    ensure(Number(rows[i]) === (i + 1) / 2, message)
    const part = rows[i + 1].trim().split(/\s*、\s*/)
    ensure(
      part.length === Math.min(3, Number(total) - codes.length) && part.every((code) => codeRe.test(code)),
      message,
    )
    codes.push(...part)
  }
  ensure(new Set(codes).size === Number(total), message)
  const filters = preferences({ early: end[1] === '10 点后', friday: end[2] === '周五休息' })
  return { major: major.trim(), year, term, codes, filters }
}

const size = 4
const one = (value) => (value ? [value] : [])
const pageCount = (g) => Math.max(1, Math.ceil(g.options.length / size))
const roll = (n, count) => (n + count) % count
const range = (a, b) => (a === b ? String(a) : a + '–' + b)

// The host sanitizes declarative cards to four actions each. Keep one question
// in focus, and keep the selected values when paging between questions.
export function createDraft(study, defaults) {
  let stream = 0,
    question = 0,
    page = 0
  let filters = structuredClone(defaults)
  const choices = study.streams.map((s) => ({
    alternatives: s.manual ? [] : s.alternatives.map(() => undefined),
    electives: s.manual ? [] : s.pools.map(() => []),
    manual: [],
  }))
  let project, sport
  const selected = () => choices[stream]
  const current = () => study.streams[stream]
  function groups() {
    const s = current(),
      c = selected(),
      all = []
    if (study.sports.length) {
      all.push({
        name: '体育项目',
        subtitle: study.sports.length + ' 项可选 · 按官网课号排列',
        options: study.sports.map((p) => ({ key: p.key, name: p.name, info: p.codes.join(' / ') })),
        values: one(project?.key),
        pick(key) {
          project = study.sports.find((p) => p.key === key)
          sport = project.codes.length === 1 ? project.codes[0] : undefined
          if (!sport) {
            question = 1
            page = 0
          }
        },
      })
      if (project && project.codes.length > 1)
        all.push({
          name: project.name + ' · 班别',
          subtitle: '请按 SIS 的修读限制选择一个课号。',
          options: project.codes.map((code) => ({ key: code, name: code, info: project.name })),
          values: one(sport),
          pick(code) {
            sport = code
          },
        })
    }
    function courses(name, values, options, min, max, choose) {
      all.push({
        name,
        values,
        subtitle: options.length
          ? '从 ' + options.length + ' 门中选 ' + range(min, max) + ' 门，点已选课程可取消。'
          : '此组请在官网原文核对课程范围。',
        options: options.map((code) => ({
          key: code,
          name: code,
          info: values.includes(code) ? '已选择' : '可选择',
        })),
        pick(code) {
          const next = values.includes(code)
            ? values.filter((c) => c !== code)
            : max === 1
              ? [code]
              : [...values, code]
          ensure(next.length <= max, '请先取消已选课程。')
          choose(next)
        },
      })
    }
    if (s.manual) {
      const allowed = [...new Set([...s.alternatives.flat(), ...s.pools.flatMap((p) => p.options)])]
      courses('学年或跨校区课程', c.manual, allowed, 1, Math.min(30, allowed.length), (next) => {
        c.manual = next
      })
    } else {
      s.alternatives.forEach((g, i) =>
        courses('替代课 ' + (i + 1), one(c.alternatives[i]), g, 1, 1, (next) => {
          c.alternatives[i] = next[0]
        }),
      )
      s.pools.forEach((pool, i) =>
        courses('选修课 ' + (i + 1), c.electives[i], pool.options, pool.take, pool.max, (next) => {
          c.electives[i] = next
        }),
      )
    }
    return all
  }
  function exportDraft() {
    const result = selectCourses(study, { stream, ...selected(), sport })
    return structuredClone({
      ...result,
      major: study.major,
      year: study.year,
      filters,
      sources: study.sources,
    })
  }
  function act(key) {
    const all = groups(),
      group = all[question]
    if (key === 'next') {
      stream = roll(stream + 1, study.streams.length)
      question = page = 0
      return current().name
    }
    if (key === 'early') {
      filters.early = !filters.early
      return filters.early ? '已排除 10 点前的课' : '已允许早课'
    }
    if (key === 'friday') {
      filters.days = filters.days.includes(4) ? filters.days.filter((d) => d !== 4) : [...filters.days, 4]
      return filters.days.includes(4) ? '已排除周五' : '已允许周五'
    }
    ensure(group, '当前没有可选分组。')
    if (key === 'prevItem' || key === 'nextItem') {
      question = roll(question + (key === 'nextItem' ? 1 : -1), all.length)
      const next = all[question]
      page = Math.max(0, Math.floor(next.options.findIndex((item) => next.values.includes(item.key)) / size))
      return next.name
    }
    if (key === 'prevPage' || key === 'nextPage') {
      page = roll(page + (key === 'nextPage' ? 1 : -1), pageCount(group))
      return group.name + ' · 第 ' + (page + 1) + ' 组'
    }
    const item = /^pick[0-3]$/.test(key) && group.options[page * size + Number(key.at(-1))]
    ensure(item, '此选项不可用，请刷新。')
    group.pick(item.key)
    return item.name
  }
  function cards({ field, action, tab = false }) {
    const all = groups(),
      group = all[question],
      s = current(),
      count = all.length
    const result = []
    const at = group && pageCount(group)
    const fields = [
      field('方向', s.name, 'accent'),
      field('官网原文', '第 ' + s.page + ' 页'),
      field('推荐课', s.required.join('、') || '需按原文选择'),
      field(
        '待选项',
        [s.manual ? '需分学期核对' : s.alternatives.length + ' 组替代课', s.pools.length + ' 组选修'].join(
          ' · ',
        ),
      ),
    ]
    if (study.sports.length)
      fields.push(
        field(
          '体育',
          project ? project.name + ' · ' + (sport || '待选班别') : '待选择',
          sport ? 'accent' : 'muted',
        ),
      )
    if (s.review || study.warnings.length)
      fields.push(field('待核对', study.warnings.join(' · ') || '请核对原文的脚注与要求', 'warn'))
    result.push({
      fields,
      badge: '方向 ' + (stream + 1) + ' / ' + study.streams.length,
      badgeTone: 'accent',
      actions: [
        ...(study.streams.length > 1 ? [action('next', '换方向')] : []),
        ...(count > 1 ? [action('prevItem', '上一项'), action('nextItem', '下一项')] : []),
        action('home', '返回'),
      ],
    })
    if (group) {
      const options = group.options.slice(page * size, (page + 1) * size)
      // The 24.1 console has a non-wrapping action row. For long sets of
      // course numbers use numbered buttons, keeping the full labels above.
      const width = options.reduce(
        (sum, { name }) =>
          sum + 32 + Array.from(name).reduce((w, c) => w + (c.charCodeAt(0) > 127 ? 11 : 7), 0),
        0,
      )
      const numbered = tab && width > 252
      result.push({
        title: group.name + ' · ' + (question + 1) + ' / ' + count,
        badge: at > 1 ? '第 ' + (page + 1) + ' / ' + at + ' 组' : group.values.length ? '已选择' : '待选择',
        badgeTone: group.values.length ? 'ok' : 'accent',
        subtitle: group.subtitle + (at > 1 ? ' · 在清单下方翻组。' : ''),
        fields: options.map(({ key, name, info }, i) =>
          field(
            (numbered ? i + 1 + ' · ' : '') + (group.values.includes(key) ? '✓ ' : '') + name,
            info,
            group.values.includes(key) ? 'accent' : 'muted',
          ),
        ),
        actions: options.map(({ name }, i) => action('pick' + i, numbered ? '选 ' + (i + 1) : name)),
      })
    }
    let ready, issue
    try {
      ready = exportDraft()
    } catch (error) {
      const missing = all.find((g) => g.values.length === 0)
      issue =
        missing && missing.options.length && /请选择|须选择|请从第|请为每个|数量不符/.test(error.message)
          ? '还需选择' + missing.name + (missing === group ? '，请在上方选择。' : '，可用「下一项」切换。')
          : error.message
    }
    const c = selected()
    const codes = ready?.codes || [
      ...s.required,
      ...c.alternatives.filter(Boolean),
      ...c.electives.flat(),
      ...c.manual,
      ...one(sport),
    ]
    const copyable = ready && simpleFilters(filters)
    const separate = tab && at > 1
    const filterActions = [
      action('early', filters.early ? '允许早课' : '不要早八'),
      action('friday', filters.days.includes(4) ? '允许周五' : '周五没课'),
    ]
    const chosen = copyable
      ? [
          field('课序清单', study.term + ' · ' + study.year + ' 级 · ' + codes.length + ' 门', 'accent'),
          field('专业', study.major),
        ]
      : []
    for (let i = 0; i < codes.length; i += 3)
      chosen.push(field('课号 ' + String(i / 3 + 1).padStart(2, '0'), codes.slice(i, i + 3).join('、')))
    result.push({
      title: '本学期清单',
      badge: ready ? codes.length + ' 门' : '待选完',
      badgeTone: ready ? 'ok' : 'muted',
      subtitle: copyable
        ? '复制本卡文字，在课序工作台按 Ctrl + V 排课。'
        : ready
          ? '含自定义条件，请由本机适配器直接读取。'
          : issue,
      fields: [
        ...chosen,
        field(
          '条件',
          [filters.early ? '10 点后' : '允许早课', filters.days.includes(4) ? '周五休息' : '允许周五'].join(
            ' · ',
          ),
        ),
      ],
      actions: [
        ...(at > 1 ? [action('prevPage', '上一组'), action('nextPage', '下一组')] : []),
        ...(!separate ? filterActions : []),
      ],
    })
    if (separate)
      result.push({
        title: '调整时间',
        subtitle: '更改仅用于本次清单。复制到工作台时会带入这两项偏好。',
        fields: [],
        actions: filterActions,
      })
    return result
  }
  return {
    cards,
    act,
    exportDraft,
    setFilters(next) {
      filters = structuredClone(next)
    },
  }
}
