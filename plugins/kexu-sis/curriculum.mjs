/* CUHK-Shenzhen Registry. Parse the recommended term table, not the
   graduation requirements or a list of every course in the handbook. */
const clean = (x) =>
  String(x || '')
    .normalize('NFKC')
    .replace(/[\u00ad\u200b-\u200f\ufeff]/g, '')
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
const base = 'https://registry.cuhk.edu.cn'
const page = (n) => base + '/page/' + String(n)
const known = {
  金融工程: 'FE Financial Engineering 金工',
  金融学: 'FINA Finance',
  经济学: 'ECON Economics',
  会计学: 'ACCT Accounting',
  统计学: 'STAT Statistics',
  电子与计算机工程: 'ECE Electronic and Computer Engineering',
  英语: 'English Studies',
  数学与应用数学: 'MATH Mathematics and Applied Mathematics 数学',
  物理学: 'PHY Physics',
  计算机科学与技术: 'CSE CS Computer Science and Engineering 计算机 计科',
  数据科学与大数据技术: 'DSBDT Data Science and Big Data Technology 数据科学 数据大数据',
  大数据管理与应用: 'BMA Big Data Management and Applications',
  人工智能: 'AI Artificial Intelligence',
  市场营销: 'MKTG Marketing',
  国际商务: 'GBS Global Business Studies',
  生物医学工程: 'BME Biomedical Engineering',
  国际组织与全球治理: 'IOGG',
  生物信息学: 'BIM Bioinformatics',
  生物科学: 'BIO Biological Sciences',
  材料科学与工程: 'MSE',
  化学: 'CHEM Chemistry',
  新能源科学与工程: 'ENER',
  应用心理学: 'APSY Psychology',
  药学: 'PHM Pharmacy',
  翻译: 'TRA Translation',
  城市管理: 'UM Urban Management',
}
function matches(m, q) {
  const s = clean(q).toLowerCase()
  return m.name.toLowerCase().includes(s) || (known[m.name] || '').toLowerCase().includes(s)
}
function findMajor(majors, q) {
  const original = clean(q).toLowerCase().trim()
  const s = original.replace(/专业$/, '').trim()
  return (
    majors.find((m) => m.name.toLowerCase() === original) ||
    majors.find((m) => m.name.toLowerCase() === s) ||
    majors.find(
      (m) =>
        known[m.name]?.toLowerCase().split(' ').includes(s) &&
        !s.match(/^(?:and|of|the|studies|science|engineering|data|management|big)$/),
    ) ||
    majors.find((m) => known[m.name]?.toLowerCase().includes(' ' + s) && s.includes(' ')) ||
    null
  )
}
function choose(files, year) {
  const eligible = files
    .filter((x) => x.from <= year && x.until >= year)
    .sort((a, b) => b.from - a.from || a.until - b.until)
  if (!eligible.length)
    throw Error('教务处当前页面没有适用于 ' + year + ' 级的文件，请核对入学年份或查阅原文。')
  if (
    eligible.length > 1 &&
    eligible[0].from === eligible[1].from &&
    eligible[0].until === eligible[1].until &&
    eligible[0].url !== eligible[1].url
  )
    throw Error('该年级有多份修读计划，请先查看教务处原文。')
  return eligible[0]
}
function lines(items) {
  const result = []
  // Bring superscripts to the baseline of their own row before grouping.
  for (const v of items
    .map(([x, y, str, w, h]) => ({
      x,
      y: y + (h < 9.3 && /^(?:[[]?\w{1,3}[\]]?|st|nd|rd|th)$/.test(str) ? 4.1 : 0),
      str: clean(str),
      w,
      h,
    }))
    .sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (!v.str) continue
    let row = result.at(-1)
    if (!row || Math.abs(row.y - v.y) > 3.9) {
      row = { y: v.y, items: [] }
      result.push(row)
    }
    row.items.push(v)
  }
  return result.map((r) => {
    r.items.sort((a, b) => a.x - b.x)
    r.text = join(r.items)
    return r
  })
}
function join(items) {
  let s = '',
    end = -10
  for (const part of items) {
    s += (part.x - end > 1.5 ? ' ' : '') + part.str
    end = part.x + part.w
  }
  return clean(s)
    .replace(/\s+([,\]\)])/g, '$1')
    .replace(/\[\s*(\d)\s*\]/g, '[$1]')
    .replace(/\b([12])\s*(st|nd)\s*(?:term|semester)\b/gi, '$1$2 term')
}
const termHead = /^(1(?:st)?|2(?:nd)?|first|second)\s*(?:term|semester)\b/i
const foot =
  /^(?:total\b|explanatory notes|notes?:|last update|\[\d\]\s*(?:applicable|for|students)|page\s+\d)/i
const labels =
  /\b((?:required |elective )?school package(?:\s*(?:required|electives?))?|major (?:required|electives?|core|compulsory)(?: course)?(?:\(s\))?|(?:required|elective|core|compulsory) courses?(?:\(s\))?|major requirement|free electives?|faculty package|university core|concentration (?:electives?|required)|(?:Research Component\/)?(?:Capstone Course\/)?Final Year Project)\s*[:：]/gi
const longCode = /\b([A-Z]{2,6})\s*(\d{4}[A-Z]{0,2})\b/g
function courseNames(pages) {
  const names = {},
    units = {},
    electives = []
  let list = false,
    elective = false
  for (const a of pages) {
    const rows = lines(a)
    if (rows.some((r) => /^(?:course list|.*?course code\s*course title)/i.test(r.text))) list = true
    if (!list) continue
    for (const r of rows) {
      if (/major elective|electives? courses?/i.test(r.text) && !/^[A-Z]{2,6}\d{4}/.test(r.text))
        elective = true
      const m = r.text.match(/^([A-Z]{2,6}\d{4}[A-Z]{0,2})\b/)
      if (!m) continue
      let c = m[1],
        title = r.items
          .filter((t) => t.x > r.items[0].x + 27 && /[\u3400-\u9fff]/.test(t.str))
          .map((t) => t.str)
          .join('')
      if (!title)
        title = r.items
          .filter((t) => t.x > r.items[0].x + 27 && /[A-Za-z]{3}/.test(t.str))
          .map((t) => t.str)
          .join(' ')
      if (title && title.length < 69) names[c] = title
      const last = r.items.at(-1)
      if (last.x > 405 && /^[1-9]$/.test(last.str)) units[c] = +last.str
      if (elective && !electives.includes(c)) electives.push(c)
    }
  }
  return { names, units, electives }
}
function groupCodes(text, track = '') {
  const t = clean(text)
    .replace(/\b([A-Z]{2,6})\s+(\d{4}[A-Z]{0,2})\b/g, '$1$2')
    .replace(/([A-Z\d])\s*\(\s*or\s*/gi, '$1 or ')
    .replace(/\bOR\b/g, 'or')
  let subject = '',
    last = 0
  const groups = []
  let lastSeen = false
  const re = /(?<![A-Za-z\d])([A-Z]{2,6})?(\d{4}[A-Z]{0,2})(?![A-Za-z\d])(?:\s*\[([12])\])?/g
  for (const m of t.matchAll(re)) {
    const sep = t.slice(last, m.index)
    if (m[1]) subject = m[1]
    else if (!subject || !lastSeen || !/^([\s.,/()&]|or|and|and\/or|\[[a-z\d]\])*$/i.test(sep)) continue
    const code = subject + m[2]
    if (/^(?:YEAR|TERM|PAGE|FROM|NOTE|UNIT|COURSE)/.test(code)) continue
    const alt = /(?:\bor|\/)\s*$/i.test(sep)
    if (!alt || !groups.length) groups.push([])
    groups.at(-1).push({ code, note: m[3] || '' })
    last = m.index + m[0].length
    lastSeen = true
  }
  return groups
    .map((xs) => {
      // The note in "STA2002 or 2002H[1]" applies to the whole alternative.
      const shared = xs.at(-1)?.note && !xs.slice(0, -1).some((x) => x.note) ? xs.at(-1).note : ''
      return [
        ...new Set(
          xs.filter((x) => !track || !(x.note || shared) || (x.note || shared) === track).map((x) => x.code),
        ),
      ]
    })
    .filter((xs) => xs.length)
}
function parseBlock(value, track = '') {
  const raw = clean(value),
    groups = [],
    pools = [],
    notes = []
  const matches = Array.from(raw.matchAll(labels))
  const chunks = []
  if (!matches.length || matches[0].index > 0)
    chunks.push(['', raw.slice(0, matches[0]?.index || raw.length)])
  for (let i = 0; i < matches.length; i++)
    chunks.push([
      matches[i][1],
      raw.slice(matches[i].index + matches[i][0].length, matches[i + 1]?.index || raw.length),
    ])
  for (const [label, chunk] of chunks) {
    const content = clean(chunk)
    if (!content) continue
    const elective =
      /elective/i.test(label) || (/elective/i.test(content) && !/required|package/i.test(label))
    const oneOf = content.match(
      /(?:select|choose|take)?\s*\b(one(?: or two)?|two|three|four|any one|1|2|3|4)\s+(?:(?:elective\s+)?courses?\s+)?(?:from|of|among)\b/i,
    )
    const take = (x) => ({ one: 1, two: 2, three: 3, four: 4 })[x?.toLowerCase()] || Number(x) || 1
    if (oneOf) {
      const pre = content.slice(0, oneOf.index)
      groups.push(...groupCodes(pre, track))
      const opts = groupCodes(content.slice(oneOf.index), track).flat()
      if (!opts.length && track && /\[[12]\]\s*$/.test(content) && !content.endsWith('[' + track + ']'))
        continue
      if (opts.length || elective)
        pools.push({
          take: take(oneOf[1]),
          max: /one or two/i.test(oneOf[1]) ? 2 : take(oneOf[1]),
          options: opts,
          note: content,
        })
      else notes.push(content)
      continue
    }
    const list = groupCodes(content, track)
    if (elective || /\bor none\b/i.test(content)) {
      if (!list.length && track && /\[[12]\]\s*$/.test(content) && !content.endsWith('[' + track + ']'))
        continue
      const n = content.match(/\b(one|two|three|four|[1-4])\s+(?:elective )?course/i)
      const optional = /\bor none\b/i.test(content)
      pools.push({
        take: optional ? 0 : take(n?.[1]),
        max: optional ? 1 : take(n?.[1]),
        options: list.flat(),
        note: content,
      })
      continue
    }
    if (list.length) groups.push(...list)
    else if (!track || !/\[[12]\]/.test(content)) notes.push((label ? label + ' · ' : '') + content)
  }
  return { raw, groups, pools, notes }
}
// Cross-campus tables repeat the term label once per column. Handle each
// column separately, and keep the host-campus choices for explicit review.
function multiCampus(allRows) {
  const patterns = []
  const three = /\b(1(?:st)?|2(?:nd)?)\s+term\s+\1\s+term\s+\1\s+term\b/i
  for (let i = 0; i < allRows.length; i++) {
    const rows = allRows[i],
      head = rows.findIndex((r) => /major programme requirement of/i.test(r.text))
    const first = rows.findIndex((r) => three.test(r.text))
    if (head < 0 || first < 0) continue
    const header = rows
      .slice(head, first)
      .map((r) => r.text)
      .join(' ')
      .split(/Recommended Course Pattern/i)[0]
    const desc = clean(
      header
        .replace(/^.*?requirement of\s*/i, '')
        .replace(/\s*\(CUHK(?:\(SZ\))?\)/gi, '')
        .replace(/\[[a-z]\]/gi, ''),
    )
    const bits = desc.split(/\s*&\s*/)
    const materialFirst = bits.length === 2 && /Materials Science and Engineering/i.test(bits[0])
    const name =
      (materialFirst ? bits[1] : bits[0]).replace(/\s*\(CUHK.*$/i, '') +
      (materialFirst && !/^X\b/.test(bits[1])
        ? /\&[^&]*CUHK\(SZ\)/i.test(header)
          ? ' · 深圳'
          : ' · 香港'
        : '')
    const xs = rows[first].items
      .filter((v) => /^(?:1|1st|1st term|1 term)$/i.test(v.str))
      .slice(-3)
      .map((v) => v.x)
    if (xs.length !== 3 || xs[1] - xs[0] < 80 || xs[2] - xs[1] < 80) continue
    const columns = rows.slice(head, first).find((r) => /University Core Requirements/i.test(r.text))
    const end = columns?.items.filter((t) => /^units?$/i.test(t.str)).map((t) => t.x) || []
    const hi = xs.map(
      (x, k) => end.find((t) => t > x + 80 && t < (xs[k + 1] || x + 295)) || (xs[k + 1] || x + 215) - 24,
    )
    const terms = {}
    let n = 0,
      cell
    for (let j = i; j < Math.min(i + 4, allRows.length); j++) {
      const rr = allRows[j]
      if (
        j > i &&
        (!rr.some((r) => three.test(r.text)) ||
          rr.some((r) => /major programme requirement of|Recommended Course Pattern - Chinese/i.test(r.text)))
      )
        break
      for (const row of rr.slice(i === j ? first : 0)) {
        const m = row.text.match(three)
        if (m) {
          if (n >= 8 || +m[1][0] !== (n % 2) + 1) {
            cell = null
            break
          }
          cell = terms[++n] = { page: j + 1, fields: ['', '', ''] }
          continue
        }
        if (/summer session.*summer session|^Total |^explanatory notes/i.test(row.text)) cell = null
        if (!cell) continue
        for (let k = 0; k < 3; k++) {
          const line = join(row.items.filter((t) => t.x >= xs[k] - 6 && t.x < hi[k] - 2))
          if (line && !/^(?:\d{1,2}|[-*])$/.test(line)) cell.fields[k] = clean(cell.fields[k] + ' ' + line)
        }
      }
    }
    for (const t of Object.values(terms)) {
      const groups = [],
        pools = [],
        notes = ['联合培养含跨校区学期。仅勾选能在深圳校区 SIS 查询的课程，另校课程以对应校区安排为准。']
      for (const [k, s] of t.fields.entries()) {
        if (!s) continue
        const block = parseBlock(s)
        if (k === 1) groups.push(...groupCodes(s))
        else {
          groups.push(...block.groups)
          pools.push(...block.pools.map((p) => ({ ...p, columnOnly: true })))
        }
      }
      const seen = new Set()
      t.groups = groups.map((g) => g.filter((c) => !seen.has(c) && seen.add(c))).filter((g) => g.length)
      Object.assign(t, {
        raw: t.fields
          .map((s, k) => ['第一主修', '大学核心', '第二主修或自由选修'][k] + ' · ' + (s || '—'))
          .join('\n'),
        pools,
        notes,
        cross: true,
      })
      delete t.fields
    }
    if (n === 8) patterns.push({ name, terms, page: i + 1 })
  }
  const named = patterns.filter((p) => !/^X(?:\s|$)/.test(p.name))
  return named.length ? named : patterns
}
function patterns(pages) {
  const allRows = pages.map(lines)
  if (allRows.some((a) => a.some((r) => /term\s+1(?:st)? term\s+1(?:st)? term/i.test(r.text))))
    return multiCampus(allRows)
  const patterns = []
  let current = null
  for (let i = 0; i < pages.length; i++) {
    let rows = allRows[i]
    const withYear = rows.find((r) => /^(?:First Year|1st Year).*1(?:st)? term/i.test(r.text))
    if (withYear) {
      const begin = withYear.items.findLast((v) => /^(?:1|1st|1st term|1 term)$/i.test(v.str))?.x
      if (begin)
        rows = rows.map((r) =>
          r.y < withYear.y
            ? r
            : {
                ...r,
                text: join(r.items.filter((t) => t.x >= begin - 7)),
                items: r.items.filter((t) => t.x >= begin - 7),
              },
        )
    }
    const first = rows.findIndex((r) => termHead.test(r.text))
    if (first < 0) continue
    const above = rows.slice(0, first)
    let header = above.findLastIndex((r) =>
      /major programme requirement|recommended course pattern|recommended study pattern/i.test(r.text),
    )
    if (header < 0 && (!current || current.sections.length >= 8 || current.lastPage !== i)) continue
    const units = above.flatMap((r) => r.items).findLast((t) => /^units?$/i.test(t.str))
    const xLimit = units ? units.x - 20 : 462
    const heading = above.filter((r) => /Major Programme Requirement/i.test(r.text)).at(-1)?.text || ''
    let name = clean(
      above
        .slice(Math.max(0, header))
        .map((r) => join(r.items.filter((t) => t.x < xLimit)))
        .join(' '),
    )
      .replace(/^.*?(?:recommended (?:course|study) pattern|major programme requirement of)\s*(?:for )?/i, '')
      .trim()
      .replace(/^\((.+)\)$/, '$1')
    name = name.replace(/(?:^|\s)(?:st|nd|rd|th)$/i, '').trim()
    if (!name || /requirement/i.test(name)) name = heading.replace(/^.*?requirement of\s*/i, '')
    if (!name || /^\d+$/.test(name)) name = '方案 ' + (patterns.length + 1)
    const streamNote = rows.some((r) => /Quantitative Finance Stream only/i.test(r.text))
    if (header >= 0 || !current) {
      current = { name, page: i + 1, sections: [], lastPage: i + 1, streamNote }
      patterns.push(current)
    }
    current.lastPage = i + 1
    let item = null
    for (let r of rows.slice(first)) {
      if (foot.test(r.text)) break
      const text = join(r.items.filter((t) => t.x <= xLimit && t.x >= 42))
      const head = termHead.exec(text)
      if (head) {
        const term = /^(?:1|first)/i.test(head[1]) ? 1 : 2
        item = { term, page: i + 1, raw: text.slice(head[0].length).trim() }
        current.sections.push(item)
      } else if (item && text && !/^(?:[1-9]\d?|st|nd)$/.test(text)) item.raw = clean(item.raw + ' ' + text)
    }
  }
  const all = []
  for (const p of patterns) {
    // Some music tables share a heading but use separate, labelled branches.
    // Keep the study choice consistent across all years.
    const instruments = ['Strings', 'Woodwinds', 'Brass']
    const branches =
      instruments.every((label) => p.name.includes(label)) &&
      instruments.every((label) => p.sections.some((s) => s.raw.includes('(for ' + label + ')')))
    const variants = branches
      ? instruments.map((label) => ['', label + ' Concentration'])
      : p.streamNote
        ? [
            ['1', '量化金融'],
            ['2', '金融科技'],
          ]
        : [['', p.name]]
    for (const [track, name] of variants) {
      const terms = {}
      let next = 1
      for (const s of p.sections) {
        if (s.term !== (next % 2 ? 1 : 2)) break
        let source = s.raw
        if (branches && source.includes('(for Strings)')) {
          const instrument = name.split(' ')[0]
          source = source.replace(
            /(\d{4}) \(for Strings\)\s*\/\s*(\d{4}) \(for Woodwinds\)\s*\/\s*(\d{4}) \(for Brass\)/i,
            (_, a, b, c) => [a, b, c][instruments.indexOf(instrument)],
          )
          if (source.includes('(for Strings)') && source.includes(';')) {
            source = source.split(';').find((part) => part.includes('(for ' + instrument + ')')) || ''
          }
        }
        const block = parseBlock(source, track)
        terms[next++] = { ...block, page: s.page }
      }
      if (Object.keys(terms).length) all.push({ name, track, terms, page: p.page })
    }
  }
  if (
    !all.length &&
    pages.some((p) => p.some((v) => /programme requirement of clinical medicine/i.test(v[2])))
  ) {
    const terms = {},
      years = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth']
    let block = null
    for (const [i, a] of pages.entries()) {
      for (const row of lines(a)) {
        const m = row.text.match(/\b(first|second|third|fourth|fifth|sixth) year of attendance/i)
        if (m) {
          const n = 2 * years.indexOf(m[1].toLowerCase()) + 1
          block =
            terms[n] =
            terms[n + 1] =
              {
                raw: row.text,
                page: i + 1,
                groups: [],
                annual: true,
                notes: ['官网按学年列出课程，请按本学期安排勾选。'],
                pools: [],
              }
        }
        const course = row.text.match(/^([A-Z]{2,6}\d{4}[A-Z]?)\s*-/)
        if (course && block && !block.groups.some((g) => g[0] === course[1])) block.groups.push([course[1]])
      }
    }
    if (terms[1]) all.push({ name: '临床医学 · 按学年', terms, page: 1 })
  }
  return all
}
function sports(pages, semester) {
  const index = new Map(),
    prefix = semester === 1 ? 'PED11' : 'PED12'
  for (const a of pages) {
    for (const row of lines(a)) {
      const codes = Array.from(row.text.matchAll(/\bPED1[12]\d{2}[A-Z]?\b/g), (m) => m[0]).filter((x) =>
        x.startsWith(prefix),
      )
      if (!codes.length) continue
      const title = clean(
        row.items
          .filter((t) => t.x < 216 && /[\u3400-\u9fff]/.test(t.str))
          .map((t) => t.str)
          .join(''),
      ).replace(/\s/g, '')
      const eng = clean(
        row.items
          .filter((t) => t.x < 209 && /[a-z]/i.test(t.str) && !t.str.includes('PED'))
          .map((t) => t.str)
          .join(' '),
      )
      for (const c of codes) {
        const key = c.slice(0, 7)
        if (!index.has(key)) index.set(key, { key, name: '', codes: [] })
        const p = index.get(key)
        if (!p.codes.includes(c)) p.codes.push(c)
        if (title || !p.name) p.name = title || eng || ''
      }
    }
  }
  return [...index.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((v) => ({ ...v, name: v.name || v.key }))
}
function read(pages) {
  const spec = { patterns: patterns(pages), ...courseNames(pages) }
  // FE uses a common course directory but the first section names different
  // elective lists for the two streams. Only use closed, explicit lists.
  if (spec.patterns.some((p) => p.track)) {
    let track = '',
      list = null
    for (const page of pages) {
      for (const { text } of lines(page)) {
        if (/^(?:Quantitative Finance|FinTech) Stream$/i.test(text)) {
          track = /FinTech/i.test(text) ? '2' : '1'
          list = null
          continue
        }
        if (!track) continue
        if (/^\d+\.\s*Elective Courses\s*:/i.test(text)) {
          list = []
          continue
        }
        if (/^Total\s*:/i.test(text)) {
          const choices = groupCodes((list || []).join(' '))
          const allowed = [...new Set(choices.flat())]
          if (allowed.length > 4 && allowed.every((c) => spec.electives.includes(c))) {
            for (const pattern of spec.patterns.filter((p) => p.track === track)) {
              for (const term of Object.values(pattern.terms))
                for (const pool of term.pools) {
                  if (!pool.options.length && /major elective|courses?$/i.test(pool.note)) {
                    pool.options = allowed
                    pool.streamElective = true
                    pool.exclusive = choices.filter((g) => g.length > 1)
                  }
                }
            }
          }
          list = null
          track = ''
          continue
        }
        if (list && /^(?:[A-Z]{2,6}\s*)?\d{4}[A-Z]{0,2}\b/.test(text)) list.push(text)
      }
    }
  }
  return spec
}
export { page, clean, findMajor, matches, choose, lines, groupCodes, parseBlock, patterns, sports, read }
