import { ensure, object, schedule } from './planner.mjs'
import { codeRe } from './schedule.mjs'

// The caller chooses a stream and a value for each open group. Never silently
// choose an alternative, a gender-specific PE class or a cross-campus course.
export function selectCourses(study, selection = {}) {
  ensure(object(selection), '请提供本学期的选课条件。')
  const { stream, alternatives = [], electives = [], sport, extra = [], manual = [] } = selection
  const choices = study.streams
  const selectedStream =
    stream === undefined && choices.length === 1
      ? choices[0]
      : choices.find((s, i) => stream === i || stream === s.name)
  ensure(selectedStream, '请选择修读方向。')
  const selected = new Set()
  function add(code) {
    ensure(typeof code === 'string' && codeRe.test(code), '课程代码有误。')
    ensure(!selected.has(code), code + ' 被重复选择。')
    selected.add(code)
  }
  selectedStream.required.forEach(add)
  ensure(
    Array.isArray(alternatives) && Array.isArray(manual) && Array.isArray(electives) && Array.isArray(extra),
    '替代课程、选修和补充课程应为数组。',
  )
  if (selectedStream.manual) {
    ensure(!alternatives.length && !electives.length && manual.length, '请逐门选择本学期的跨校区或学年课程。')
    const groups = selectedStream.alternatives
    const allowed = new Set([...groups.flat(), ...selectedStream.pools.flatMap((p) => p.options)])
    for (const code of manual) {
      ensure(allowed.has(code), '请从学年或跨校区列表选课。')
      add(code)
    }
    ensure(
      groups.every((g) => g.filter((c) => selected.has(c)).length <= 1),
      '不能同时选择互为替代的课程。',
    )
  } else {
    ensure(!manual.length, '此方向已分学期，请使用推荐表选课。')
    ensure(alternatives.length === selectedStream.alternatives.length, '每组替代课程须选择一门。')
    selectedStream.alternatives.forEach((group, i) => {
      ensure(group.includes(alternatives[i]), '请从第 ' + (i + 1) + ' 组选择一门课程。')
      add(alternatives[i])
    })
    ensure(electives.length === selectedStream.pools.length, '请为每个选修组提供一个课程列表。')
    selectedStream.pools.forEach((pool, i) => {
      const codes = electives[i]
      ensure(
        Array.isArray(codes) && codes.length >= pool.take && codes.length <= pool.max,
        '第 ' + (i + 1) + ' 组选修数量不符。',
      )
      for (const code of codes) {
        ensure(pool.options.length && pool.options.includes(code), '请按原文核对选修课。')
        add(code)
      }
    })
  }
  if (study.sports.length || sport) {
    ensure(
      study.sports.some((s) => s.codes.includes(sport)),
      '请选择本学期适用的体育项目和班别。',
    )
    add(sport)
  }
  extra.forEach(add)
  for (const pool of selectedStream.pools) {
    ensure(
      (pool.exclusive || []).every((g) => g.filter((c) => selected.has(c)).length <= 1),
      '不能同时选择互为替代的选修课程。',
    )
  }
  ensure(
    selectedStream.alternatives.every((g) => g.filter((c) => selected.has(c)).length <= 1),
    '不能同时选择互为替代的课程。',
  )
  ensure(
    study.sports.flatMap((s) => s.codes).filter((c) => selected.has(c)).length <= 1,
    '体育课只能选择一项。',
  )
  ensure(selected.size && selected.size <= 30, '请保留 1–30 门课。')
  return {
    term: study.term,
    stream: selectedStream.name,
    codes: [...selected],
    warnings: study.warnings,
    review: selectedStream.review,
    summary: selectedStream.name + ' · 已选 ' + selected.size + ' 门',
  }
}

export function planSelection(study, input, solve = schedule) {
  const selection = selectCourses(study, input.selection)
  if (input.records === undefined) return selection
  ensure(Array.isArray(input.records) && input.records.length <= 120, '开课目录格式或数量有误。')
  const records = selection.codes.map((code) => {
    const matches = input.records.filter((r) => r?.code === code)
    ensure(matches.length === 1, code + ' 的开课记录缺失或不唯一。')
    return matches[0]
  })
  return {
    ...selection,
    ...solve({
      term: selection.term,
      records,
      filters: input.filters,
      locks: input.locks,
      keep: input.keep,
    }),
  }
}
