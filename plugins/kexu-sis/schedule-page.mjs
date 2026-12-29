// Standalone closure embedded verbatim in the desktop host and passed to
// Playwright by the Cordis browser bridge. Only My Class Schedule has access.
// Scanning returns academic identifiers/status, no table contents or account data.
export function schedulePage(command) {
  'use strict'
  const origin = 'https://sis.cuhk.edu.cn'
  const isList = (u) => u.origin === origin &&
    /^\/ps[cp]\/csprd(?:_\d+)?\/EMPLOYEE\/HRMS\/c\/SA_LEARNER_SERVICES(?:_2)?\.SSR_SSENRL_LIST\.GBL\/?$/i.test(u.pathname)
  const portal = (u) => u.origin === origin && /^\/psp\/csprd(?:_\d+)?\/EMPLOYEE\/HRMS\/h\//i.test(u.pathname)
  const fail = (message) => ({ type: 'incomplete', message })
  const clean = (v) => String(v || '').normalize('NFKC').replace(/[‐‑‒–—−]/g, '-').replace(/[\u00ad\u200b-\u200f]/g, '').replace(/\s+/g, ' ').trim()
  const txt = (e) => clean(e?.innerText || e?.textContent)
  const visible = (e) => {
    if (!e?.isConnected || e.closest('[hidden],[inert],[aria-hidden="true"]') || !e.getClientRects().length) return false
    const s = e.ownerDocument.defaultView.getComputedStyle(e)
    return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity !== 0
  }
  const query = (d, sel) => [...d.querySelectorAll(sel)].filter(visible)
  const termRe = /(?:20\d\d\s*[-/至]\s*(?:20)?\d\d)(?:\s*(?:学年|学年度|學年|academic year))?[\s,./-]*(?:(?:term|semester)\s*[12]\b|(?:first|second)\s+term|summer(?: session| term)?|(?:第\s*)?[一二12]\s*[学學]期|秋季(?:学期)?|春季(?:学期)?|暑期(?:学期)?|夏季(?:学期)?)/i
  const careerRe = /\b(?:Undergraduate|UGRD|UGCU|UG|TPG|RPG|Taught Postgraduate|Research Postgraduate)\b|本科生?|授课型研究生|研究型研究生/i
  const fromTerm = (s) => clean(s).match(termRe)?.[0].replace('學', '学') || ''
  const fromCareer = (s) => clean(s).match(careerRe)?.[0] || ''
  const account = (doc) => doc.querySelector('a.link_btn[href="https://sis.cuhk.edu.cn/sso/login_en.html"]') ||
    query(doc, 'input[type="password"]').length
  if (location.origin !== origin || account(document)) return { type: 'login' }
  if (!isList(location) && !portal(location)) return { type: 'home' }
  const docs = []
  function collect(doc, depth) {
    if (depth > 3) return
    if (isList(doc.defaultView.location)) docs.push(doc)
    for (const f of query(doc, 'iframe,frame')) {
      if (![f.id, f.name].some((s) => /^(?:TargetContent|ptifrmtgtframe)$/i.test(s))) continue
      try {
        const u = f.contentWindow.location
        if ((isList(u) || portal(u)) && f.contentDocument) collect(f.contentDocument, depth + 1)
      } catch {}
    }
  }
  collect(document, 0)
  if (!docs.length) return { type: portal(location) ? 'home' : 'busy' }
  const loading = (d) => d.readyState !== 'complete' || !d.body ||
    query(d, '[id^="WAIT_win"],[aria-busy="true"],#processing,.PSProcessing').length
  if (docs.some(loading)) return { type: 'busy' }
  const content = docs.filter((d) => query(d, 'table[id^="SSR_DUMMY_RECVW$"],table[id^="CLASS_MTG_VW$"],[id^="DERIVED_SSS_SCT_SSR_PB_GO"],[id^="DERIVED_SSS_SCT_SSS_TERM_LINK"],.SSSKEYTEXT,h1,h2').length)
  const d = content.length === 1 ? content[0] : docs.length === 1 ? docs[0] : null
  if (!d) return fail('发现多个课表视图。请保留一个列表后重新读取。')
  if (account(d)) return { type: 'login' }
  if (query(d, '[role=alertdialog],[role=dialog],.psmodalpopup,#ptModal,#ptModTable').length)
    return fail('请先在学校窗口处理当前提示。')
  if (query(d, 'input,img,iframe').some((e) => /captcha|verification.?code|验证码|驗證碼/i.test([e.id, e.name, e.title, e.alt].join(' '))))
    return { type: 'challenge' }
  if (query(d, '[id^="P_CLASS_NAME$"],[id^="SSR_REGFORM_V"],[id^="DERIVED_REGFRM1_CLASS_NBR"]').length)
    return fail('当前是购物车或验证报告，请打开「我的课程表」。')
  const single = (xs) => xs.length === 1 ? xs[0] : null
  const enabled = (e) => e && !e.disabled && e.getAttribute('aria-disabled') !== 'true' && !e.matches(':disabled')
  const exactControl = (prefix, re) => single(query(d, 'button,a,input[type=button],input[type=submit]').filter((e) => {
    if (!enabled(e) || e.hasAttribute('download') || e.target && e.target !== '_self') return false
    const href = e.getAttribute('href') || ''
    if (href && !/^(?:#|javascript:)/i.test(href)) return false
    if (/(?:delete|drop|swap|logout|remove|finish|enroll|submit_enrl)/i.test(href)) return false
    return (e.id === prefix || e.id.startsWith(prefix + '$')) && re.test(clean(e.value || txt(e) || e.title))
  }))
  const radios = query(d, 'input[type=radio]').filter((e) => [e.id, e.name].some((s) => /^SSR_DUMMY_RECV1\$sels\$/i.test(s)))
  const go = exactControl('DERIVED_SSS_SCT_SSR_PB_GO', /^(?:Continue|Go|继续|繼續|前往|确定)(?:\s*>>)?$/i)
  const termRows = radios.map((e) => {
    const tr = e.closest('tr,[role=row]')
    const term = fromTerm(txt(tr?.querySelector('[id^="TERM_CAR$"],[id^="TERM_VAL$"]')) || txt(tr))
    const career = fromCareer(txt(tr?.querySelector('[id^="CAREER$"]')) || txt(tr))
    return { term, career, checked: e.checked, enabled: !!enabled(e) }
  })
  // No free-form actions or selectors cross the bridge. Recheck the entire
  // displayed term list before each read-only radio selection or navigation.
  const act = (view, control) => {
    const stamp = JSON.stringify(view)
    if (command.op === 'listScan') return { ...view, stamp }
    if (command.op !== 'listAct' || command.stamp !== stamp || !enabled(control) || !visible(control))
      return { error: 'stale' }
    control.click()
    return { ok: true }
  }
  if (radios.length) {
    if (!go || radios.length > 32 || termRows.some((r) => !r.term)) return fail('请在 SIS 手动选择目标学期和课程层次。')
    const chosen = termRows.filter((r) => r.checked && r.enabled)
    const key = command.key
    const button = key === 'listGo' && chosen.length === 1 ? go :
      /^listTerm(?:0|[1-9]\d?)$/.test(key) ? radios[Number(key.slice(8))] : null
    return act({ type: 'listTerms', terms: termRows }, button)
  }
  const head = query(d, '.SSSKEYTEXT,[id*="STDNTKEY_DESCR"],[id*="SSS_PAGE_KEYDESCR"],[id*="STRM_DESCR"],[id^="TERM_CAR$"],[id^="TERM_VAL$"],[id*="TERM_DESCR"],.PALEVEL0SECONDARY,.PAPAGEFIELD,.PAPAGEFIELDLONG,h1,h2,h3')
    .map(txt).filter((s) => fromTerm(s))
  const terms = [...new Set(head.map(fromTerm))]
  const term = terms[0] || ''
  if (terms.length > 1) return fail('页面出现多个学期，无法确认当前课表。')
  const levelLabels = query(d, '[id^="CAREER$"],[id*="ACAD_CAREER"],[id*="ACAD_CAR_DESCR"]').map(txt)
  const levels = [...new Set([...head, ...levelLabels].map(fromCareer).filter(Boolean))]
  if (levels.length > 1) return fail('正式课表出现多个课程层次，请选择一个。')
  const career = levels[0] || ''
  const change = exactControl('DERIVED_SSS_SCT_SSS_TERM_LINK', /^(?:Change Term|更改学期|更换学期|更改學期|切换学期)$/i)
  if (command.op === 'listAct' && command.key === 'listChange')
    return act({ type: 'listHeader', term, career }, term && change)
  if (command.op !== 'listScan' && !(command.op === 'listAct' && command.key === 'listFilters')) return { error: 'stale' }
  if (!term) return fail('未能核对学期。请在「我的课程表」选择目标学期和列表查看。')
  const changeStamp = change ? JSON.stringify({ type: 'listHeader', term, career }) : ''
  const incomplete = (message) => ({ ...fail(message), term, career, changeStamp })
  const body = d.body.innerText || ''
  if (/session (?:has )?expired|会话已过期|登录已过期/i.test(body)) return { type: 'expired' }
  // Only use labeled visibility filters on My Class Schedule. An unchecked
  // dropped-course filter must not turn a prior withdrawal into a new target.
  const filters = query(d, 'input[type=checkbox]').map((e) => {
    const name = clean(Array.from(e.labels || []).map(txt).join(' ') || e.getAttribute('aria-label') || e.title)
    const status = /^(?:show (?:enrolled|wait[ -]?listed|dropped) classes|(?:显示|顯示)(?:已注册|已註冊|已选|候补|候補|等候|已退选|已退選|已退课|已退課)(?:的)?(?:课程|課程|班级|班別)?)$/i.test(name)
    const possible = /ENRL|WAIT|ENROLL|DROPP?ED|_DROP|注册|选中|已选|候补|等候|註冊|候補|待选|退选|退课|退選|退課/i.test([e.id, e.name, name].join(' '))
    return { e, status, possible, name }
  })
  const off = filters.filter(({ e, possible, status }) => !e.checked && (status || possible))
  if (off.length) {
    const apply = single(query(d, 'button,a,input[type=button],input[type=submit]').filter((e) =>
      enabled(e) && /^DERIVED_[A-Z0-9_]*FILTER[A-Z0-9_]*(?:\$\d+)?$/i.test(e.id) &&
      /^(?:Filter|Apply Filter|Apply Filters|筛选|应用筛选|套用篩選)$/i.test(clean(e.value || txt(e))) &&
      !e.hasAttribute('download') && !e.target && /^(?:$|#|javascript:)/i.test(e.getAttribute('href') || '') &&
      !/(?:drop|swap|delete|enroll|finish|remove|logout)/i.test(e.getAttribute('href') || '')))
    if (!apply || off.length > 3 || off.some(({e,status})=>!status || !enabled(e)) ||
      filters.some(({status})=>!status) || new Set(filters.map((f)=>f.name)).size!==filters.length)
      return incomplete('请在列表里显示已注册、候补和退选课程，应用筛选后重读当前列表。')
    const view = { type:'listFilters', term, career, changeStamp, filters:filters.map(({e,name})=>[name,e.checked]) }
    const stamp = JSON.stringify(view)
    if (command.op === 'listScan') return { ...view, stamp }
    if (command.stamp !== stamp || !term) return { error:'stale' }
    for (const {e} of off) {
      if (!visible(e) || !enabled(e) || e.checked) return {error:'stale'}
      e.checked = true
    }
    if (!visible(apply) || !enabled(apply)) return {error:'stale'}
    apply.click()
    return {ok:true}
  }
  if (command.op !== 'listScan') return {error:'stale'}
  if (query(d, 'a,button').some((e) => enabled(e) && /^(?:next page|next \d+|下一页|下页|下\s*\d+\s*行)$/i.test(txt(e) || e.title)))
    return incomplete('课表还有下一页。请先显示全部课程。')
  for (const match of body.matchAll(/(?:^|\s)(\d+)\s*[-–]\s*(\d+)\s*(?:of|\/)\s*(\d+)(?=\s|$)/gi)) {
    if (+match[1] !== 1 || +match[2] < +match[3]) return incomplete('SIS 只显示了部分记录，请先展开。')
  }
  const groups = query(d, 'table[id^="SSR_DUMMY_RECVW$scroll$"]')
  const meetings = query(d, 'table[id^="CLASS_MTG_VW$scroll$"]')
  const empty = /(?:not (?:currently )?enrolled (?:in (?:any )?classes )?for (?:this|the selected) term|you (?:have|are enrolled in) no classes|(?:该学期|本学期|此学期|所选学期).{0,12}(?:没有|无|未注册|未选修).{0,10}(?:课程|班级|科目))/i.test(body)
  const rows = []
  if (!groups.length) {
    if (!(empty && !meetings.length)) return incomplete('请打开「我的课程表 → 列表查看」并展开全部课程，或返回课序粘贴完整列表。')
  } else if (empty || groups.length !== meetings.length || groups.length > 80) {
    return incomplete('正式课表的课程数和状态数不一致，未推断缺课。')
  }
  const title = (s) => clean(s).match(/^([A-Z]{2,6})\s*-?\s*(\d{3,5}[A-Z]{0,2})(?=\s*[-:：]|\s*$|\s+[A-Za-z\u3400-\u9fff])/i)
  const isCode = (m) => m && !/^(?:TERM|YEAR|CLASS|ROOM|PAGE|UNIT|GRADE|WEEK|COURSE|GROUP|BLDG|CREDIT|LEVEL|TIME|GPA|ID|NO|DAY|DATE|NBR|SESSION|STAFF|SIS|START|END)$/i.test(m[1])
  const lines = body.split(/\r?\n/).map(clean).filter(Boolean)
  const titles = lines.map(title).filter(isCode).map((m) => (m[1] + m[2]).toUpperCase())
  if (titles.length > groups.length) return incomplete('部分课程没有完整展开，请核对列表。')
  const paired = new Set()
  for (const [i, group] of groups.entries()) {
    const suffix = group.id.split('$scroll$')[1]
    const table = single(meetings.filter((t) => t.id.split('$scroll$')[1] === suffix))
    if (!table || paired.has(table)) return incomplete('班次和注册状态无法对应，请改用粘贴。')
    paired.add(table)
    let owner = group.parentElement, code = ''
    for (let n = 0; owner && n < 12; n++, owner = owner.parentElement) {
      if (!owner.contains(table)) continue
      if (query(owner, 'table[id^="SSR_DUMMY_RECVW$scroll$"]').length !== 1) break
      const list = (owner.innerText || '').split(/\r?\n/).map(title).filter(isCode)
      if (list.length === 1) { code = (list[0][1] + list[0][2]).toUpperCase(); break }
    }
    if (!code && titles.length === groups.length) code = titles[i]
    if (!code || (titles.length === groups.length && titles[i] !== code))
      return incomplete('有课程无法与注册状态对应，未继续。')
    const tableRows = (t) => [...t.rows].filter(visible).map((r) => [...r.cells].filter(visible))
    const stat = tableRows(group)
    const h = stat.findIndex((r) => r.some((c) => /^(?:(?:enrollment )?status|状态|狀態|注册状态)$/i.test(txt(c))))
    const pos = stat[h]?.findIndex((c) => /^(?:(?:enrollment )?status|状态|狀態|注册状态)$/i.test(txt(c)))
    const values = h >= 0 ? stat.slice(h + 1).map((r) => r[pos]).filter((c) => c && (txt(c) || c.querySelector('img[alt]'))) : []
    if (values.length !== 1) return incomplete('有课程未显示唯一的注册状态，请核对列表。')
    const raw = txt(values[0]) || clean(values[0].querySelector('img')?.alt)
    // Return a bounded status token only. Unknown labels are never actionable.
    const status = /^(?:enrolled|registered|pending(?: approval)?|application pending|applied|dropped|withdrawn|not enrolled|not registered|已注册|已註冊|已选|已选上|已选课|已選課|已选修|已修读|已修讀|已登记|已加选|已退选|已退選|已退课|已退課|已退修|已撤课|申请中|已申请|已提交申请|审批中|审核中|待审核|待审批|未选上|未注册)$/i.test(raw) ? raw :
      /^(?:wait[ -]?list(?:ed)?|on (?:the )?wait[ -]?list|waiting list|(?:已|已加入|在)?(?:候补|候補|等候)(?:中|列表|名单|名單|清单|清單)?)(?:\s*[#:：]?\s*\d{1,4})?$/i.test(raw) ? raw : 'unknown'
    const classes = tableRows(table)
    const n = classes.findIndex((r) => r.some((c) => /^(?:section|区段|班别|班次|班级|班別)$/i.test(txt(c))))
    const secCol = classes[n]?.findIndex((c) => /^(?:section|区段|班别|班次|班级|班別)$/i.test(txt(c)))
    const nbrCol = classes[n]?.findIndex((c) => /^(?:class(?:\s*(?:nbr|no\.?|#|number))?|课程号码|班号|班级编号|课程编号)$/i.test(txt(c)))
    const before = rows.length
    for (const tr of n < 0 ? [] : classes.slice(n + 1)) {
      const section = txt(tr[secCol]).toUpperCase().replace(/-(LEC|TUT|LAB|SEM|PRA)$/, '')
      const nbr = txt(tr[nbrCol])
      if (!/^(?:[A-Z]{1,4}\d{1,3}[A-Z]?|[A-Z]{1,2}|\d{1,3}[A-Z]?)$/.test(section) ||
        (nbr && !/^\d{1,5}$/.test(nbr))) continue
      rows.push({ code, section, nbr, status })
    }
    // A TBA/independent course can have no meeting yet. It still counts.
    if (rows.length === before) rows.push({ code, section: '', nbr: '', status })
  }
  return { type: 'schedule', term, career, changeStamp, complete: true, empty: !rows.length, rows }
}
