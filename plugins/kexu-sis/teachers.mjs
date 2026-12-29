// Instructor names are SIS display strings, not unique employee identifiers.
// Preserve "Surname, Given" and match whole names only. Do not infer a teacher
// from a room, a different component, or the previous row.
export const components = ['main', 'tut', 'lab']
export const teacherKeys = ['teacher', 'tutTeacher', 'labTeacher']
export const teacherKey = (type) => (type === 'main' ? 'teacher' : type + 'Teacher')
export const componentLabel = { main: '讲课', tut: '辅导', lab: '实验' }
export const hasTeacher = (item) => teacherKeys.some((k) => Boolean(item?.[k]))
const clean = (value) =>
  typeof value === 'string'
    ? value
        .normalize('NFKC')
        .replace(/[\u200B-\u200F\uFEFF]/g, '')
        .replace(/\s+/g, ' ')
        .replace(/\s*,\s*/g, ', ')
        .trim()
    : ''
const empty =
  /^(?:t\.?\s*b\.?\s*[adcn]\.?|tbc|staff|faculty|unassigned|to be (?:announced|determined|assigned|confirmed)|not (?:available|assigned|specified)|n\s*\/?\s*a|none|null|unknown|待定|未定|尚未确定|待公布|未公布|待安排|待分配|未安排|未指定|暂未公布|暂无|不详|未分配)$/i
export function nameOf(value) {
  const name = clean(value)
  if (
    !name ||
    name.length > 132 ||
    empty.test(name) ||
    !/\p{L}/u.test(name) ||
    /[<>\u0000-\u001f|/;、&]/.test(name) ||
    /[\r\n]/.test(value)
  )
    return ''
  return name
}
export const keyOf = (value) => nameOf(value).toLowerCase()
export function teachers(row) {
  const unique = new Map()
  const source = [
    row?.teacher ?? row?.instructor,
    ...(Array.isArray(row?.meetings) ? row.meetings : []).map((m) => m?.teacher ?? m?.instructor),
  ]
  for (const raw of source) {
    if (typeof raw !== 'string' || raw.length > 512 || empty.test(clean(raw))) continue
    for (const part of raw
      .normalize('NFKC')
      .replace(/\bN\s*\/\s*A\b/gi, '')
      .split(/[\n\r;；、|｜/／&]+/)) {
      // SIS may separate instructors with a comma followed by a line break.
      // Preserve commas inside a single "Surname, Given" display name.
      const name = nameOf(part.replace(/,\s*$/, ''))
      if (name && !unique.has(keyOf(name))) unique.set(keyOf(name), name)
    }
  }
  return [...unique.values()]
}
export function teaches(row, requested) {
  if (!requested) return true
  const key = keyOf(requested)
  return !!key && teachers(row).some((name) => keyOf(name) === key)
}
export function byTeacher(rows) {
  const groups = new Map()
  for (const row of rows) {
    for (const name of teachers(row)) {
      const key = keyOf(name)
      if (!groups.has(key)) groups.set(key, { name, rows: [] })
      groups.get(key).rows.push(row)
    }
  }
  return [...groups.values()]
}
export function teacherPins(locks) {
  const result = {}
  for (const k of teacherKeys) if (locks?.[k]) result[k] = nameOf(locks[k]) || String(locks[k])
  return result
}
export function meetsPins(parts, locks) {
  return components.every((type) => {
    const teacher = locks?.[teacherKey(type)]
    if (!teacher && !locks?.[type]) return true
    return parts.some(
      (part) =>
        part.type === type && (!locks[type] || part.section === locks[type]) && teaches(part, teacher),
    )
  })
}
export function teacherIssue(groups, locks) {
  if (!hasTeacher(locks)) return ''
  for (const type of components) {
    const wanted = locks[teacherKey(type)]
    if (!wanted) continue
    const rows = groups[type].filter((row) => teaches(row, wanted))
    const label = componentLabel[type] + '老师'
    if (!rows.length) return '未找到指定' + label + '，请刷新 SIS 或重新选择。'
    const pinned = rows.filter((row) => !locks[type] || row.section === locks[type])
    if (!pinned.length) return '固定班次与指定' + label + '不符。'
    if (!pinned.some((row) => !row.problem))
      return (
        '该' +
        label +
        '的班次均不可用（' +
        [...new Set(pinned.map((row) => row.problem))].slice(0, 3).join('、') +
        '）。'
      )
  }
  return '指定老师与关联班或时间条件无法搭配，请调整老师或时间。'
}
// Two sections can teach the same hours with different instructors. Internally
// keep the variants distinct, without disclosing names in unfiltered exports.
export function teacherVariant(parts) {
  return JSON.stringify(parts.map((r) => [r.type, teachers(r).map(keyOf).sort()]))
}
export function samePins(a, b) {
  return teacherKeys.every((k) => keyOf(a[k]) === keyOf(b[k]))
}
export function validatePins(item) {
  if (!hasTeacher(item)) return []
  const issues = []
  if (!item.code) issues.push('选老师时必须填写课程代码')
  for (const type of components) {
    const value = item[teacherKey(type)]
    if (!value) continue
    if (!nameOf(value)) issues.push('请填写一位明确的' + componentLabel[type] + '老师')
    if (type !== 'main' && !item[type]) issues.push('指定' + componentLabel[type] + '老师时需填写对应班次')
  }
  return issues
}
