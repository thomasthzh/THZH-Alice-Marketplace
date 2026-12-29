import * as T from './teachers.mjs'
/* Pure parser for one selected timetable. No evaluation of formulas or imported code. */
const clean = (v) =>
  String(v == null ? '' : v)
    .normalize('NFKC')
    .replace(/[\u200b-\u200f\ufeff]/g, '')
    .replace(/[‐‑‒–—−]/g, '-')
    .trim()
const up = (v) => clean(v).toUpperCase()
const flat = (v) => up(v).replace(/[\s_#\-.:()\/]/g, '')
const fields = ['code', 'section', 'nbr', 'tut', 'lab']
const codeRe = /^([A-Z]{2,6})(\d{3,5}[A-Z]{0,2})$/
const sectRe = /^(?:[A-Z]{1,4}\d{1,3}[A-Z]?|[A-Z]{1,2}|\d{1,3}[A-Z]?)$/
const nbrRe = /^(?!0+$)\d{1,5}$/
const courseScan = /(?<![A-Z0-9])([A-Z]{2,6})[ \t-]*(\d{3,5}[A-Z]{0,2})(?![A-Z0-9])/gi
const reserved =
  /^(?:TERM|YEAR|NO|NUM|CLASS|NBR|CODE|ROOM|CREDIT|TIME|AY|SEM|DAY|WEEK|VENUE|WKS|SEC|RM|GPA|WEEKLY|MON|TUE|WED|THU|FRI|SAT|SUN|ISBN|PAGE|ID|TEACH|START|STOP|END|DATE|MAJOR|UNITS|LECT|TUT|LAB|TITLE|STUDENT|SIS|CAMPUS|SESSION|BLOCK)$/
const alias = {
  teacher: [
    '老师',
    '教师',
    '授课教师',
    '任课教师',
    '任课老师',
    '授课老师',
    '讲课老师',
    '主讲教师',
    '主讲老师',
    'teacher',
    'instructor',
    'lecturer',
    'lectureteacher',
    'lectureinstructor',
  ],
  tutTeacher: [
    '辅导老师',
    '辅导教师',
    '辅导班老师',
    'tutTeacher',
    'tutorialteacher',
    'tutorialinstructor',
    'tutinstructor',
    'tutor',
  ],
  labTeacher: ['实验老师', '实验教师', '实验班老师', 'labTeacher', 'labinstructor', 'laboratoryinstructor'],
  code: [
    '课程代码',
    '课程编码',
    '科目代码',
    '科目编号',
    '科目编码',
    '课号',
    '课程编号',
    '课程号',
    'course',
    'coursecode',
    'code',
    'catalogcode',
    'coursenumber',
    'courseno',
    'catalog',
    'subjectcatalog',
    'subjectcatalognbr',
    '课程代码CourseCode',
    'CourseCode课程代码',
    'subjectcode',
  ],
  section: [
    '讲课班',
    '班别',
    '班级',
    '主班',
    '教学班',
    '班级代码',
    '讲座班',
    '班次',
    'section',
    'lecture',
    'lec',
    'classsection',
    'lecturesection',
    'sec',
    'sectioncode',
    '讲课班号',
  ],
  nbr: [
    '班号',
    '班级编号',
    '班级班号',
    '数字班号',
    'classnbr',
    'classnumber',
    'classno',
    'classid',
    'nbr',
    'number',
    '讲课班数字班号',
    '主班班号',
    '班号ClassNbr',
    'ClassNbr班号',
    'ClassNumber班号',
    '数字班号ClassNbr',
  ],
  tut: [
    '辅导班',
    '辅导课',
    '习题课',
    '指导教学',
    '指导班',
    '辅导班号',
    'tut',
    'tutorial',
    'tutorialsection',
    'tutorialnumber',
    'tutorialclassnbr',
    'tutorialclassnumber',
  ],
  lab: ['实验班', '实验课', '实验班号', 'lab', 'labsection', 'labclassnumber', 'laboratory', 'practical'],
  wait: [
    '候补',
    '等待名单',
    '允许候补',
    '候补意愿',
    '等候列表',
    'wait',
    'waitlist',
    'allowwaitlist',
    'waitlistifclassisfull',
  ],
  term: ['学期', '学期代码', 'semester', 'term', 'termcode', 'strm', '学年学期'],
  career: ['学业层次', '课程层次', '培养层次', 'career', 'acadcareer', 'coursecareer'],
  subject: ['subject', '学科', '课程学科'],
  catalog: ['catalognbr', 'catalognumber', '目录号'],
  type: ['component', '类型', '类别', '教学类型', '班级类型', 'kind', 'type'],
}
const keymap = new Map(Object.entries(alias).flatMap(([k, ar]) => ar.map((x) => [flat(x), k])))
function keyOf(k) {
  if (/^CLASS\s*#$/i.test(clean(k))) return 'nbr'
  return keymap.get(flat(k))
}
function term(v) {
  const t = up(v).replace(/\s+/g, ' ')
  let m = t.match(/^(?:(?:TERM|学期(?:代码)?|STRM)\s*[:=]?\s*)?(\d{2}(?:10|20|50))$/)
  if (m) return m[1]
  const y = t.match(/(20\d\d)\s*(?:[-/至]\s*(20\d\d|\d\d))?/)
  if (!y) return ''
  if (y[2] && Number(y[2]) % 100 !== (Number(y[1]) + 1) % 100) return ''
  let n = Number(y[1])
  let a = /\b(?:TERM|SEMESTER)[ -]*1\b|FIRST TERM|(?:第\s*)?[1一]\s*学期|秋季?|(?:FALL|AUTUMN)\b/.test(t)
  let b = /\b(?:TERM|SEMESTER)[ -]*2\b|SECOND TERM|(?:第\s*)?[2二]\s*学期|春季?|SPRING\b/.test(t)
  let c = /SUMMER|暑期|夏季|暑假/.test(t)
  if (Number(a) + Number(b) + Number(c) !== 1) return ''
  if (!y[2] && (c || /春|SPRING/.test(t)) && !/学年/.test(t)) n--
  return String(n).slice(-2) + (a ? '10' : b ? '20' : '50')
}
function termName(x) {
  const t = term(x)
  if (!t) return ''
  const year = 2000 + Number(t.slice(0, 2))
  return (
    year + '–' + String(year + 1).slice(-2) + ' ' + { 10: '第一学期', 20: '第二学期', 50: '暑期' }[t.slice(2)]
  )
}
function career(x) {
  const a = flat(x)
  if (!a) return ''
  if (/^(?:UG|UGRD|UNDERGRADUATE|本科|本科生)$/.test(a)) return 'UG'
  if (a === 'UGCU') return a
  if (/^(?:TPG|TAUGHTPOSTGRADUATE|授课型研究生|授课式研究生)$/.test(a)) return 'TPG'
  if (/^(?:RPG|RESEARCHPOSTGRADUATE|研究型研究生)$/.test(a)) return 'RPG'
  return ''
}
function num(x) {
  return up(x)
    .replace(/\.0+$/, '')
    .replace(/^0+(?=\d)/, '')
}
function section(x) {
  return up(x)
    .replace(/\s+/g, '')
    .replace(/-(LEC|TUT|LAB|PRA|SEM|DIS)$/, '')
}
function blank() {
  return { code: '', section: '', nbr: '', tut: '', lab: '', wait: false }
}
function normal(o) {
  const item = blank()
  item.code = up(o.code).replace(/[\s-]/g, '')
  item.section = section(o.section)
  item.nbr = num(o.nbr)
  for (const k of ['tut', 'lab']) item[k] = /^\d+(\.0+)?$/.test(clean(o[k])) ? num(o[k]) : section(o[k])
  Object.assign(item, T.teacherPins(o))
  item.wait = o.wait === true || /^(Y|YES|TRUE|1|是|允许|候补|√)$/i.test(clean(o.wait))
  return item
}
function errors(o) {
  const e = T.validatePins(o)
  if (!o.code && !o.nbr) e.push('缺少课程代码或数字班号')
  if (o.code && (!codeRe.test(o.code) || reserved.test(o.code.replace(/\d.*$/, ''))))
    e.push('课程代码格式不正确')
  if (o.nbr && !nbrRe.test(o.nbr)) e.push('Class Nbr 应为 1 至 5 位正整数')
  if (o.section && !sectRe.test(o.section)) e.push('讲课班格式不正确')
  for (const k of ['tut', 'lab'])
    if (o[k] && ((!sectRe.test(o[k]) && !nbrRe.test(o[k])) || /^0+$/.test(o[k])))
      e.push((k === 'tut' ? '辅导班' : '实验班') + '格式不正确')
  if (o.tut && o.tut === o.lab) e.push('辅导班与实验班相同')
  if (o.nbr && (o.nbr === o.tut || o.nbr === o.lab)) e.push('关联班号与主班相同')
  return e
}
function check(items) {
  const byCode = new Map(),
    byNbr = new Map(),
    issues = []
  if (items.length > 40) issues.push('一次最多导入 40 门。请只保留实际要选的教学班。')
  for (const [i, x] of items.entries()) {
    const prefix = '第 ' + (i + 1) + ' 门'
    for (const e of errors(x)) issues.push(prefix + '，' + e)
    if (x.code) {
      if (byCode.has(x.code)) issues.push(x.code + ' 有多个条目，请只保留目标班次')
      byCode.set(x.code, i)
    }
    for (const id of [x.nbr, x.tut, x.lab].filter((x) => x && nbrRe.test(x))) {
      if (byNbr.has(id) && byNbr.get(id) !== i) issues.push('班号 ' + id + ' 被不同课程重复使用')
      byNbr.set(id, i)
    }
  }
  return [...new Set(issues)]
}
function csv(text, sep) {
  const rows = []
  let row = [],
    s = '',
    quoted = false
  for (let i = 0; i < text.length; i++) {
    let c = text[i]
    if (c === '"' && quoted && text[i + 1] === '"') {
      s += '"'
      i++
      continue
    }
    if (c === '"' && (quoted || !s.trim())) {
      quoted = !quoted
      continue
    }
    if (!quoted && (c === sep || c === '\n')) {
      row.push(s)
      s = ''
      if (c === '\n') {
        rows.push(row)
        row = []
      }
    } else s += c
  }
  if (quoted) throw Error('有引号未闭合，请检查 CSV。')
  row.push(s)
  rows.push(row)
  return rows
}
function ocrHints(s) {
  const fix = (t) => t.replace(/[OI|]/g, (v) => (v === 'O' ? '0' : '1')).replace(/\s/g, '')
  return up(s)
    .replace(/(20\d\d)\s*[•·.一]\s*(\d\d)/g, '$1-$2')
    .replace(/(?<![A-Z0-9])([A-Z]{3})\s*((?:[\dIO|]\s*){3}[\dIO|])([A-Z]?)(?![A-Z0-9])/g, (m, x, y, z) => {
      if (
        reserved.test(x) ||
        (!/\d/.test(y) &&
          !/^(?:MAT|CSC|ECE|DDA|PHY|ENG|ACT|BIO|CHM|STA|ECO|FIN|MGT|MKT|GEB|GEA|GEC|GED|GEF|DSA|ERG|CHN|MED|BME|BCH)$/.test(
            x,
          ))
      )
        return m
      return x + fix(y) + z
    })
    .replace(/(?<![A-Z0-9])([LTPB])\s*([OI|\d]\s*[OI|\d])(?![A-Z0-9])/g, (m, x, y) => x + fix(y))
    .replace(/\(\s*([0-9IO|]{3,5})\s*\)/g, (m, n) => '(' + fix(n) + ')')
}
function parse(input, kind = 'text') {
  let items = [],
    issues = [],
    review = [],
    dupes = 0,
    terms = new Set(),
    careers = new Set(),
    linked = [],
    raw = '',
    structured = false
  const fail = (m) => {
    if (issues.length < 16) issues.push(m)
  }
  const note = (m) => {
    if (review.length < 12 && !review.includes(m)) review.push(m)
  }
  function setTerm(v, where) {
    if (!clean(v)) return
    let t = term(v)
    if (t) terms.add(t)
    else fail(where + '无法识别学期「' + clean(v).slice(0, 35) + '」')
  }
  function add(obj, where) {
    if (items.length >= 150) throw Error('一次最多导入 40 门课程。')
    const o = normal(obj)
    if (
      clean(obj.wait) &&
      !/^(?:yes|true|no|false|y|n|1|0|是|允许|候补|否|不允许|√|×)$/i.test(clean(obj.wait))
    )
      fail(where + '候补意愿请填「是」或「否」')
    const e = errors(o)
    if (e.length) {
      fail(where + e.join('，'))
      return
    }
    if (items.some((q) => fields.every((k) => q[k] === o[k]) && T.samePins(q, o) && q.wait === o.wait)) {
      dupes++
      return
    }
    items.push(o)
  }
  function objRow(r, where) {
    if (!r || typeof r !== 'object') {
      if (typeof r === 'string' || typeof r === 'number') return loose(String(r), where, true)
      fail(where + '不是课程条目')
      return
    }
    let o = {}
    for (const [k, v] of Object.entries(r)) {
      const key = keyOf(k)
      if (!key || v == null) continue
      if (T.teacherKeys.includes(key) && typeof v !== 'string') {
        fail(where + '老师栏请填写一位老师的完整姓名')
        return
      }
      if (!clean(v)) continue
      if (typeof v === 'object') {
        fail(where + '「' + k + '」里有多个候选，请先选定班次')
        return
      }
      if (o[key] && clean(o[key]) !== clean(v)) {
        fail(where + '重复的列「' + k + '」')
        return
      }
      o[key] = clean(v)
    }
    if (!o.code && o.subject && o.catalog) o.code = o.subject + o.catalog
    setTerm(o.term, where)
    if (o.career) {
      const p = career(o.career)
      if (p) careers.add(p)
      else fail(where + '课程层次无法识别')
    }
    if (!o.code && !o.section && !o.nbr && !o.tut && !o.lab && !o.wait && !T.hasTeacher(o)) return
    if (o.code) {
      let combined = up(o.code).match(
        /^([A-Z]{2,6}\s*\d{3,5}[A-Z]{0,2})\s*[- ]\s*([A-Z]{1,3}\d{1,3}[A-Z]?)(?:-(?:LEC|TUT|LAB))?\s*(?:\((\d{1,5})\))?$/,
      )
      if (combined) {
        if (
          (o.section && section(o.section) !== combined[2]) ||
          (o.nbr && combined[3] && num(o.nbr) !== num(combined[3]))
        ) {
          fail(where + '课程与班次信息不一致')
          return
        }
        o.code = combined[1]
        o.section = combined[2]
        o.nbr = o.nbr || combined[3]
      }
    }
    let nested = up(o.section).match(/^([A-Z0-9]+)(?:-(?:LEC|TUT|LAB))?\s*\((\d{1,5})\)$/)
    if (nested) {
      if (o.nbr && num(o.nbr) !== num(nested[2])) {
        fail(where + '班号不一致')
        return
      }
      o.section = nested[1]
      o.nbr = nested[2]
    }
    const type = up(o.type)
    if (
      /^(TUT|TUTORIAL|辅导课|指导教学|LAB|LABORATORY|实验课|PRA|PRACTICAL)$/.test(type) ||
      (/^(T|P|LAB)\d/.test(up(o.section)) && !type && !o.tut && !o.lab)
    ) {
      if (!o.code || !(o.section || o.nbr)) {
        fail(where + '无法把关联班次配给主课')
        return
      }
      if (linked.length >= 150) throw Error('关联班条目过多。')
      const key = /^T|辅导|指导教学/.test(type || up(o.section)) ? 'tut' : 'lab'
      const teacherKey = T.teacherKey(key)
      const name = o[teacherKey] || o.teacher
      if (
        (name && !T.nameOf(name)) ||
        (o.teacher && T.keyOf(o.teacher) !== T.keyOf(name)) ||
        (key === 'tut' ? o.labTeacher : o.tutTeacher)
      ) {
        fail(where + '请为关联班填写一位明确的对应老师')
        return
      }
      linked.push({
        code: normal(o).code,
        key,
        teacher: T.nameOf(name),
        val: o.nbr || o.section,
        where,
      })
      return
    }
    add(o, where)
  }
  function loose(line, where, allowBare) {
    let s = up(line)
      .replace(/^[•●▪*\-]\s+/, '')
      .replace(/^\d{1,2}[.)、]\s+/, '')
      .replace(/([LTPB]\d{2})(?=LECTURE|TUTORIAL|LABORATORY|PRACTICAL)/g, '$1 ')
    if (!s || s.startsWith('//') || s.startsWith('# ')) return
    if (
      /^(?:学期(?:代码)?|TERM|STRM)\s*[:= ]/.test(s) ||
      /^20\d\d[-/]\d{2,4}.*(?:学期|TERM|暑期|SUMMER|FALL|SPRING)/.test(s)
    ) {
      const match = Array.from(s.matchAll(courseScan)).find((m) => !reserved.test(m[1]))
      if (!match) {
        setTerm(s, where)
        return
      }
      setTerm(s.slice(0, match.index), where)
      s = s.slice(match.index)
    }
    if (allowBare && /^(?:#|CLASS\s*(?:NO|NBR|NUMBER)|班号)?\s*[:#]?\s*\d{3,5}$/.test(s)) {
      let n = s.match(/\d+$/)[0]
      if (/^20\d\d$/.test(n) && s === n) note('发现形似年份的数字，请核对 Class Nbr。')
      add({ nbr: n }, where)
      return
    }
    if (allowBare && /^\d{3,5}(?:[,，;、\s]+\d{3,5})+$/.test(s)) {
      s.split(/[,，;、\s]+/).forEach((n) => add({ nbr: n }, where))
      return
    }
    const found = Array.from(s.matchAll(courseScan)).filter(
      (m) =>
        !reserved.test(m[1]) && (!['ocr', 'grid', 'ics'].includes(kind) || /^\d{4}[A-Z]{0,2}$/.test(m[2])),
    )
    if (!found.length) {
      if (allowBare) fail(where + '未识别「' + s.slice(0, 44) + '」')
      return
    }
    for (let j = 0; j < found.length; j++) {
      const m = found[j]
      let tail = s.slice(m.index + m[0].length, found[j + 1]?.index || s.length)
      const o = { code: m[1] + m[2] }
      const lead = s.slice(0, m.index).trim()
      if (j === 0 && /^(?:#|班号|CLASS\s*NBR)?\s*\d{3,5}[\s,|:]*$/.test(lead)) o.nbr = lead.match(/\d+/)[0]
      if (tail.length > 1024) throw Error('单条班次信息过长。')
      const related = [
        ...tail.matchAll(
          /(?:^|[^A-Z0-9])((?:T|P|LAB|LA|B|L|LEC|TUT|D|S)\d{1,3}[A-Z]?)(?:-(LEC|TUT|LAB|PRA|DIS|SEM))?(?![A-Z0-9])(?:\s*\((\d{1,5})\))?/g,
        ),
      ]
      const types = related.map((q) =>
        q[2] === 'LEC'
          ? 'section'
          : q[2] === 'TUT' || /^T/.test(q[1])
            ? 'tut'
            : q[2] === 'LAB' || /^(?:P|LAB|B)/.test(q[1])
              ? 'lab'
              : 'section',
      )
      for (let k = 0; k < related.length; k++) {
        const q = related[k],
          key = types[k],
          v = key === 'section' ? q[1] : q[3] || q[1]
        if (o[key] && o[key] !== v) fail(where + o.code + ' 有多个班次，请只留一个')
        o[key] = v
        if (q[3] && key === 'section') {
          if (o.nbr && o.nbr !== q[3]) fail(where + '出现多个数字班号')
          o.nbr = q[3]
        }
        tail = tail.replace(q[0], ' ')
      }
      const ns = [
        ...tail.matchAll(
          /(?:\bCLASS\s*(?:NBR|NO|NUMBER)|数字班号|班号|#)\s*[:=]?\s*(\d{1,5})(?!\d)|\((\d{3,5})\)/g,
        ),
      ]
      for (const n of ns) {
        let v = n[1] || n[2]
        if (o.nbr && o.nbr !== v) fail(where + '出现多个数字班号')
        o.nbr = v
        tail = tail.replace(n[0], ' ')
      }
      if (/^[ \t,|;-]*\d{3,5}[ \t,|;-]*$/.test(tail) && !o.nbr && !['ocr', 'ics', 'grid'].includes(kind)) {
        o.nbr = tail.match(/\d+/)[0]
        tail = ''
      }
      if (/\bWAITLIST\b|允许候补/.test(tail)) {
        note('候补仅按明确的表格列或编辑选项处理，请核对。')
      }
      if (tail.replace(/[\s,|;/、+\-:()]+/g, '') || (j === 0 && lead && !o.nbr))
        note('部分文字没有用于匹配，请核对课程和班次。')
      if (!o.section && (o.tut || o.lab) && !o.nbr) {
        for (const k of ['tut', 'lab'])
          if (o[k]) {
            if (linked.length >= 150) throw Error('关联班条目过多。')
            linked.push({ code: o.code, key: k, val: o[k], where })
          }
      } else add(o, where)
    }
  }
  function rows(data) {
    if (!Array.isArray(data) || data.length > 3000) throw Error('请导入单份预选课表，最多 3,000 行。')
    let h = -1,
      map = []
    for (let i = 0; i < Math.min(data.length, 35); i++) {
      const keys = data[i].map(keyOf)
      const cls = data[i].findIndex((v) => /^(?:CLASS|班级信息|课程班级)$/i.test(clean(v)))
      if (cls >= 0) keys[cls] = keys.includes('code') ? 'section' : 'code'
      if (
        keys.includes('code') ||
        keys.includes('nbr') ||
        (keys.includes('subject') && keys.includes('catalog'))
      ) {
        h = i
        map = keys
        break
      }
    }
    if (h >= 0) {
      structured = true
      for (let i = 0; i < h; i++)
        for (const c of data[i]) if (clean(c).length > 4 && term(c)) terms.add(term(c))
      for (let i = h + 1; i < data.length; i++) {
        let r = data[i],
          o = Object.create(null)
        if (!r.some((c) => clean(c))) continue
        if (map.some((k) => T.teacherKeys.includes(k)) && r.slice(map.length).some((c) => clean(c))) {
          fail('第 ' + (i + 1) + ' 行有多余的列，含逗号的姓名请用双引号括起。')
          continue
        }
        for (let k = 0; k < map.length; k++)
          if (map[k] && clean(r[k])) {
            if (o[map[k]] && clean(o[map[k]]) !== clean(r[k])) fail('第 ' + (i + 1) + ' 行有重复列')
            o[map[k]] = r[k]
          }
        if (!Object.keys(o).length) {
          if (
            r
              .slice(0, map.length)
              .some((v) => Array.from(up(v).matchAll(courseScan)).some((m) => !reserved.test(m[1])))
          )
            note('有些课程出现在未映射的列中，请核对。')
          continue
        }
        objRow(o, '第 ' + (i + 1) + ' 行，')
      }
    } else {
      const grid = data.some(
        (r) =>
          r.filter((v) => /^(?:周|星期)[一二三四五六日天]|^(?:MON|TUE|WED|THU|FRI|SAT|SUN)/i.test(clean(v)))
            .length > 1,
      )
      if (grid) {
        kind = 'grid'
        note('已从周课表提取课程，请核对讲课班和辅导班。')
      }
      data.forEach((r, i) => {
        let label = '第 ' + (i + 1) + ' 行，'
        if (grid) {
          for (const v of r)
            if (clean(v) && /[A-Z]/i.test(clean(v))) loose(clean(v).replace(/\n/g, ' '), label, false)
        } else loose(r.map(clean).join(' '), label, true)
      })
    }
  }
  if (Array.isArray(input)) {
    raw = input.map((r) => r.join('\t')).join('\n')
    rows(input)
  } else {
    raw = String(input || '')
      .replace(/^\ufeff/, '')
      .replace(/\r\n?/g, '\n')
    if (
      raw.length > 64000 ||
      (raw.split('\n').some((s) => s.length > 4096) && kind !== 'json') ||
      raw.split('\n').length > 1500
    )
      throw Error('文件包含过多文本。请只保留预选课程。')
    if (kind === 'ocr') {
      raw.split('\n').forEach((line, i) => {
        const hint = ocrHints(line)
        if (hint !== up(line))
          note('根据班次格式推测「' + clean(line).slice(0, 42) + '」为「' + hint.slice(0, 42) + '」。')
        loose(hint, '第 ' + (i + 1) + ' 行，', false)
      })
      note('来自本机文字识别，请对照原图核对每个班号，按需另选老师。')
    } else if (kind === 'json' || /^\s*[\[{]/.test(raw)) {
      let obj
      try {
        obj = JSON.parse(raw)
      } catch {
        throw Error('JSON 格式错误，请检查引号和逗号。')
      }
      let arr = Array.isArray(obj) ? obj : obj?.items || obj?.courses || obj?.classes || obj?.plan
      if (
        !Array.isArray(arr) ||
        arr.length > 150 ||
        arr.some((x) => Array.isArray(x?.sections) || Array.isArray(x?.alternatives))
      )
        throw Error('请提供一份选定班次的 JSON 列表，不能导入整份开课目录。')
      if (!Array.isArray(obj)) {
        setTerm(obj.term || obj.term_code, '文件中')
        if (obj.career) {
          let c = career(obj.career)
          if (c) careers.add(c)
          else fail('课程层次无法识别')
        }
      }
      structured = true
      arr.forEach((x, i) => objRow(x, '第 ' + (i + 1) + ' 门，'))
    } else if (kind === 'ics' || /BEGIN:VCALENDAR/i.test(raw)) {
      const events = raw.replace(/\n[ \t]/g, '').match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/gi) || []
      if (events.length > 3000) throw Error('日历过大，请只保留预选课程。')
      for (const e of events) {
        const t = e.match(/^SUMMARY(?:;[^:\n]*)?:(.*)$/im)?.[1] || ''
        loose(t.replace(/\\n/gi, ' ').replace(/\\([,;])/g, '$1'), '日历中', false)
      }
      note('只读取日历标题中的班次。已合并相同条目，请核对。')
    } else {
      const sep = raw.includes('\t')
        ? '\t'
        : raw.includes(',')
          ? ','
          : raw.includes('，')
            ? '，'
            : raw.includes(';')
              ? ';'
              : '\u0001'
      rows(csv(raw, sep))
    }
  }
  for (const link of linked) {
    let a = items.filter((x) => x.code === link.code)
    if (!a.length) {
      add({ code: link.code }, link.where)
      a = items.filter((x) => x.code === link.code)
    }
    const v = section(link.val)
    if (a.length !== 1 || (a[0][link.key] && a[0][link.key] !== v)) {
      fail(link.where + link.code + ' 的关联班次不唯一')
      continue
    }
    const teacherKey = T.teacherKey(link.key)
    if (link.teacher) {
      if (a[0][teacherKey] && T.keyOf(a[0][teacherKey]) !== T.keyOf(link.teacher)) {
        fail(link.where + link.code + ' 的关联班老师不一致')
        continue
      }
      a[0][teacherKey] = link.teacher
    }
    if (a[0][link.key] === v) dupes++
    a[0][link.key] = v
  }
  if (terms.size > 1) fail('课表包含多个学期，请拆成单学期文件。')
  if (careers.size > 1) fail('请按课程层次分开导入。')
  if (!items.length && !issues.length) fail('未找到课程。请填写课程代码或 Class Nbr 后再导入。')
  if (items.some((x) => !x.section && !x.nbr)) note('有课程未指定讲课班，只在 SIS 结果唯一时选择。')
  if (items.some((x) => x.wait)) note('有课程允许候补，请核对后再执行。')
  if (items.some((x) => !x.code) && (!terms.size || items.some((x) => !x.code && x.nbr.length < 3)))
    note('仅提供数字班号的课程，请核对目标学期。')
  if (items.some((x) => x.code && !/^[A-Z]{2,6}\d{4}[A-Z]{0,2}$/.test(x.code)))
    note('部分课号不是常见的四位数字格式，请检查是否误读了教室号。')
  return {
    items,
    term: [...terms][0] || '',
    career: [...careers][0] || '',
    issues: [...new Set(issues)],
    review,
    dupes,
    raw,
    structured,
    kind,
  }
}
function stringify(items, termId = '', careerId = '') {
  return JSON.stringify({ term: termId, career: careerId, items: items.map(normal) }, null, 2)
}
export {
  clean,
  up,
  term,
  termName,
  career,
  blank,
  normal,
  check,
  parse,
  stringify,
  codeRe,
  fields,
  errors,
  num,
}
