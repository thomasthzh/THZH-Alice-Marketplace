/* Browser adapter for the active SIS document only. No remote library, cookie or credential access. */
export function sisPage(command) {
  'use strict'
  const origin = 'https://sis.cuhk.edu.cn'
  const component = (u) =>
    (u.origin === origin &&
      u.pathname
        .match(
          /^\/ps[cp]\/csprd(?:_\d+)?\/EMPLOYEE\/HRMS\/c\/SA_LEARNER_SERVICES(?:_2)?\.(SSR_SSENRL_(?:CART|ADD)|CLASS_SEARCH|SSR_CLASS_SEARCH)\.GBL\/?$/i,
        )?.[1]
        ?.toUpperCase()) ||
    ''
  const school = (u) => component(u).startsWith('SSR_SSENRL_')
  const portal = (u) => u.origin === origin && /^\/psp\/csprd(?:_\d+)?\/EMPLOYEE\/HRMS\/h\//i.test(u.pathname)
  if (
    location.origin !== origin ||
    document.querySelector('a.link_btn[href="https://sis.cuhk.edu.cn/sso/login_en.html"]')
  )
    return { type: 'login' }
  if (!school(location) && !portal(location))
    return { type: /\/sso\/|[?&]cmd=(?:login|expire|logout)/i.test(location.href) ? 'login' : 'home' }
  const normalize = (v) =>
    String(v || '')
      .normalize('NFKC')
      .replace(/[‐‑‒–—−]/g, '-')
      .replace(/[\u200b-\u200f\u00ad]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  const upper = (v) => normalize(v).toUpperCase()
  function visible(e) {
    if (
      !e ||
      !e.isConnected ||
      !e.getClientRects().length ||
      e.closest('[hidden],[inert],[aria-hidden="true"]')
    )
      return false
    const style = e.ownerDocument.defaultView.getComputedStyle(e)
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0
  }
  const text = (e) => normalize(e?.innerText || e?.textContent || '')
  const all = (s, d) => Array.from(d.querySelectorAll(s))
  const docs = []
  function frames(d, depth = 0, insideCart = school(location)) {
    if (depth > 4 || !d.body) return
    if (insideCart) docs.push(d)
    for (let f of all('iframe,frame', d))
      try {
        if (!visible(f) || !f.contentDocument) continue
        const u = f.contentWindow.location
        // An embedded CLASS_SEARCH is a legitimate step of the cart wizard.
        // Never turn a standalone catalog, arbitrary frame or other SIS module into a cart.
        const target =
          /^(?:TargetContent|ptifrmtgtframe)$/i.test(f.name) ||
          /^(?:TargetContent|ptifrmtgtframe)$/i.test(f.id)
        if ((insideCart && component(u)) || (!insideCart && target && school(u)))
          frames(f.contentDocument, depth + 1, true)
        else if (target && portal(u)) frames(f.contentDocument, depth + 1, false)
      } catch {}
  }
  frames(document)
  if (!docs.length) return { type: document.readyState === 'complete' ? 'home' : 'busy' }
  let score = -1,
    d = document
  const inlineCaptcha = new Set()
  const markers =
    '[id^="P_CLASS_NAME$"],[id^="DERIVED_REGFRM1_CLASS_NBR"],[id^="DERIVED_REGFRM1_SSR_PB_SRCH"],[id^="SSR_DUMMY_RECV1$sels$"],[id^="CLASS_SRCH_WRK2_SSR_PB_"],[id^="DERIVED_CLS_DTL_NEXT_PB"],[id^="DERIVED_SSS_SCT_SSR_PB_GO"],[id^="SSR_CLS_TBL_R"],[id^="DERIVED_REGFRM1_SSR_PB_SUBMIT"],[id^="SSR_REGFORM_VW$"],[id^="SSR_REGFORM_VR$"],[id^="SSR_CLSRCH_WRK_"],[id^="DERIVED_REGFRM1_SSR_VIEW_STAT_RPT"]'
  for (const doc of docs) {
    let q = all(markers, doc).filter(visible).length + (doc === document ? 0 : 0.01)
    if (q >= score) {
      d = doc
      score = q
    }
    if (
      doc.readyState === 'loading' ||
      all('#WAIT_win0,#WAIT_win1,[id^="WAIT_win"],#processing,[aria-busy="true"],.PSProcessing', doc).some(
        visible,
      )
    )
      return { type: 'busy' }
    if (all('input[type=password]', doc).some(visible)) return { type: 'login' }
    // On CUHK(SZ)'s cart the enrollment CAPTCHA is present even with zero rows.
    // It belongs to Enroll. Never read its answer or send an automated Enroll here.
    const pic = doc.getElementById('imgCaptcha'),
      answer = doc.getElementById('inputValue')
    const cartGate =
      visible(pic) &&
      visible(answer) &&
      pic.tagName === 'IMG' &&
      answer.tagName === 'INPUT' &&
      all('[id^="DERIVED_REGFRM1_CLASS_NBR"],[id^="DERIVED_REGFRM1_SSR_PB_SRCH"]', doc).some(visible) &&
      all('[id^="SSR_REGFORM_VW$scroll$"],[id^="P_CLASS_NAME$"],[id^="P_NO_CLASSES$"]', doc).some(visible) &&
      !pic.closest('[role=dialog],[role=alertdialog],.psmodalpopup,#ptModal,#ptModTable')
    if (cartGate) inlineCaptcha.add(doc)
    if (
      all('input:not([type=hidden]),img,iframe', doc).some(
        (e) =>
          visible(e) &&
          !(cartGate && (e === pic || e === answer)) &&
          /captcha|verif(?:y|ication)[ _-]*(?:code|img)|验证码|驗證碼|校验码|check_?code|auth_?code|vcode|yanzheng|valid_?code|security_?code|validate_?code/i.test(
            [e.id, e.name, e.alt, e.title, e.placeholder, e.getAttribute('aria-label')].join(' '),
          ),
      )
    )
      return { type: 'challenge' }
  }
  if (!d.body) return { type: 'busy' }
  const row = (e) => e?.closest('tr,[role=row]')
  const txt = text(d.body)
  if (
    !inlineCaptcha.has(d) &&
    /(?:请输入|請輸入|输入以下|验证码[: ]|验证码图片|图片验证码|刷新验证码|please enter (?:the )?verification code|enter (?:the )?code (?:shown|below)|captcha)/i.test(
      txt,
    ) &&
    /验证码|驗證碼|verification code|captcha|code (?:shown|below)/i.test(txt)
  )
    return { type: 'challenge' }
  if (
    /your peoplesoft session has expired|session (?:has )?expired|会话已过期|已超时.*登录|not signed in/i.test(
      txt,
    )
  )
    return { type: 'expired' }
  const els = (s, parent = d) => all(s, parent).filter(visible)
  const attr = (e, k) => normalize(e?.getAttribute(k))
  const label = (e) =>
    normalize(
      e?.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(e.type)
        ? e.value
        : e?.innerText || e?.alt || attr(e, 'aria-label') || e?.title || e?.querySelector('img')?.alt,
    )
      .replace(/^>>\s*|\s*>>$/g, '')
      .trim()
  const id = (e) => e?.id || e?.name || ''
  const enabled = (e) => e && !e.disabled && attr(e, 'aria-disabled') !== 'true' && !e.matches(':disabled')
  const ctl = els('a,button,input[type=button],input[type=submit],input[type=image],[role=button]')
  const fields = els(
    'input:not([type]),input[type=text],input[type=search],input[type=number],select,input[type=checkbox],input[type=radio]',
  ).filter((e) => e.id !== 'inputValue')
  const labels = (e) =>
    [e.title, e.placeholder, attr(e, 'aria-label'), ...Array.from(e.labels || []).map(text)]
      .filter(Boolean)
      .join(' ')
  const unique = (a) => (a.length === 1 ? a[0] : null)
  const pref = (e, s) => id(e) === s || id(e).startsWith(s + '$')
  function control(name, re, base = ctl) {
    let group = base.filter((e) => enabled(e) && name && pref(e, name))
    if (!group.length && re) group = base.filter((e) => enabled(e) && re.test(label(e)))
    if (group.length > 1 && group.every((e) => label(e) === label(group[0]) && pref(e, name))) return group[0]
    return unique(group)
  }
  function field(name, re, type) {
    const a = fields.filter((e) => !type || e.matches(type))
    return unique(a.filter((e) => pref(e, name))) || unique(a.filter((e) => re && re.test(labels(e))))
  }
  const byId = (s) => d.getElementById(s)
  const eventMap = new Map()
  function mark(key, e, kind = 'click') {
    if (!enabled(e) || !visible(e)) return ''
    if (
      kind === 'click' &&
      /^(?:delete|drop|swap|edit|remove|logout|sign out|删除|退课|交换|调换|撤销|移除|退出|注销)\b/i.test(
        label(e),
      )
    )
      return ''
    eventMap.set(key, { e, kind })
    return key
  }
  const input = (key, e) => {
    if (!e) return null
    return {
      key: mark(
        key,
        e,
        e.tagName === 'SELECT' ? 'select' : e.type === 'checkbox' || e.type === 'radio' ? 'check' : 'write',
      ),
      value: e.type === 'checkbox' || e.type === 'radio' ? !!e.checked : String(e.value || ''),
      options:
        e.tagName === 'SELECT'
          ? Array.from(e.options)
              .filter((o) => !o.disabled)
              .map((o) => [o.value, text(o)])
          : null,
    }
  }
  const msgSelector =
    '#DERIVED_CLSMSG_ERROR_TEXT,[id^="DERIVED_CLSMSG_ERROR_TEXT$"],.PSERROR,.PSERRORTEXT,.PSERRORMSG,.ps_error,[role=alert],#alertmsg,#popupText,[id^="DERIVED_SASSMSG_SSR_MSG_TEXT"],[id^="DERIVED_SASSMSG_ERROR_TEXT"],[id*="ERROR_MESSAGE"],[id^="DERIVED_REGFRM1_ERROR"],[id*="MSG_TEXT"]'
  const msgParts = [
    ...new Set(
      docs
        .flatMap((doc) => els(msgSelector, doc).map(text))
        .filter(
          (m) => m && !/^The Search by My Requirements feature is not available at this time\.?$/i.test(m),
        ),
    ),
  ]
  const msg = msgParts.join(' ').slice(0, 360)
  const errorRe =
    /unavailable|error\b|\bunable\b|not (?:available|found|open|allowed|permitted|eligible|valid)|invalid class|not have (?:a )?(?:valid |an )?enrollment|no (?:valid |active )?(?:enrollment|appointment)|not authorized|cannot (?:be )?(?:add|enroll)|not returned any|no classes were found|no results|class (?:is )?closed|not meet|not been added|已满|无效|错误|失败|无权|不允许|不能|无法|没有有效|未返回|未找到|未开放|尚未开始|搜索没有|不满足|时间冲突/i
  let failure = msgParts.find((m) => errorRe.test(m))
  const modal = docs
    .flatMap((doc) =>
      els('[role=alertdialog],.psmodalpopup,#ptModal,#ptModTable,#popupMessage,.ps_box-popup,#alertbox', doc),
    )
    .filter((x) => text(x))
  if (modal.length && !modal.some((x) => x.querySelector(markers)))
    return { type: 'dialog', message: normalize(msg || text(modal[0])).slice(0, 270) }
  const page = {
    type: 'unknown',
    message: msg,
    term: '',
    controls: {},
    cart: [],
    identities: [],
    codes: [],
    sections: [],
    numbers: [],
    related: [],
    results: [],
    terms: [],
    notes: [],
  }
  const termPat =
    /(?:20\d{2}\s*[-\/至]\s*(?:20)?\d{2})(?:\s*(?:学年|年度|学年度|ACADEMIC YEAR))?[\s,./-]*(?:TERM\s*[12]|(?:FIRST|SECOND)\s+TERM|SUMMER(?: SESSION| TERM)?|(?:第\s*)?[一二12]\s*学期|秋季(?:学期)?|春季(?:学期)?|暑期(?:学期)?|夏季(?:学期)?)/i
  const termLabel = els(
    '[id^="DERIVED_REGFRM1_SSR_STDNTKEY_DESCR"],[id*="SSS_PAGE_KEYDESCR"],[id*="DESCR100"],[id*="STRM_DESCR"],[id^="TERM_CAR"],[id^="TERM_VAL$"],[id*="ACAD_TERM"],[id*="TERM_DESCR"],.SSSKEYTEXT,.PALEVEL0SECONDARY,.PAPAGEFIELD,.PAPAGEFIELDLONG,h1,h2,h3',
  )
    .map(text)
    .find((t) => termPat.test(t))
  page.term = (termLabel || txt.slice(0, 2500)).match(termPat)?.[0] || ''
  const careerPart = (termLabel || '')
    .split('|')
    .map(normalize)
    .find((v) =>
      /^(?:Undergraduate|本科生?|UGCU|UG|TPG|RPG|Taught Postgraduate|Research Postgraduate|授课型研究生|研究型研究生)$/i.test(
        v,
      ),
    )
  page.career = careerPart || ''
  const termSelect = field('CLASS_SRCH_WRK2_STRM', null, 'select')
  if (termSelect) page.term = termSelect.value || page.term
  const parseClass = (str) => {
    const s = upper(str)
    const m = s.match(
      /(?:^|[^A-Z0-9])([A-Z]{2,6})\s*-?\s*(\d{3,5}[A-Z]{0,2})\s*(?:-\s*|\s+)([A-Z]{0,4}\d{1,3}[A-Z]?|[A-Z]{1,2})(?:\s*-\s*[A-Z]{2,5})?\s*\(\s*(\d{1,5})\s*\)/,
    )
    if (!m) return null
    return { code: m[1] + m[2], section: m[3], nbr: String(+m[4]) }
  }
  const numVal = (v) => (/^\d{1,5}$/.test(normalize(v)) ? String(+normalize(v)) : '')
  const extractSec = (str) => {
    let s = upper(str)
    return s.match(/(?:^|[^A-Z0-9])((?:LAB|LEC|TUT|[A-Z]{1,2})\d{1,3}[A-Z]?)(?=$|[\s\-()\/])/i)?.[1] || ''
  }
  const addControl = (key, fieldId, rx) => {
    const e = control(fieldId, rx)
    if (e) page.controls[key] = mark(key, e)
  }
  const nextCtl = control(
    'DERIVED_CLS_DTL_NEXT_PB',
    /^(?:Next|下一项|下一步|加入购物车|添加到购物车|Add to (?:Shopping )?Cart)$/i,
  )
  const finishCtl = control('DERIVED_REGFRM1_SSR_PB_SUBMIT', /^(?:Finish Enrolling|完成注册|完成选课)$/i)
  const termC = control('DERIVED_SSS_SCT_SSR_PB_GO', /^(?:Continue|继续)$/i)
  const termRadios = fields.filter(
    (e) =>
      e.type === 'radio' &&
      (id(e).startsWith('SSR_DUMMY_RECV1$sels$') ||
        e.name.startsWith('SSR_DUMMY_RECV1$sels$') ||
        termPat.test(text(row(e)))),
  )
  const cartNumber = field(
    'DERIVED_REGFRM1_CLASS_NBR',
    /Enter Class N(?:br|umber)|输入班号|输入班级号|班级编号/i,
    'input[type=text],input[type=number],input:not([type])',
  )
  const searchSub = field(
    'SSR_CLSRCH_WRK_SUBJECT',
    /Course Subject|^Subject$|课程学科|^学科$/i,
    'select,input[type=text]',
  )
  const searchButton = control('CLASS_SRCH_WRK2_SSR_PB_CLASS_SRCH', /^(Search|搜索|搜尋|查找)$/i)
  const searchHeading =
    /\bEnter Search Criteria\b|\bSearch for Classes\b|输入搜索条件|輸入搜尋條件|搜索班级|搜尋班級/i.test(txt)
  const cartHeading = /\bShopping Cart\b|购物车|購物車/i.test(txt)
  const returnLabel = (e) =>
    label(e)
      .replace(/^[<>«‹←⟵❮\s]+|[<>»›→\s]+$/g, '')
      .trim()
  const backLabel =
    /^(?:(?:return|back)\s+to\s+(?:the\s+)?(?:enrollment\s+)?shopping\s+cart|(?:返回|回到|回到原|回返)(?:到|至)?\s*(?:注册|註冊|选课|選課)?\s*(?:购物车|購物車))$/i
  const tabLabel = /^(?:(?:enrollment\s+)?shopping\s+cart|(?:注册|註冊|选课|選課)?(?:购物车|購物車))$/i
  function directCart(e) {
    const raw = attr(e, 'href')
    if (!raw || /^(?:#|javascript:)/i.test(raw)) return false
    try {
      const url = new URL(raw, d.baseURI)
      return (
        component(url) === 'SSR_SSENRL_CART' &&
        !url.username &&
        !url.password &&
        Array.from(url.searchParams).every(([k, v]) =>
          /^page$/i.test(k)
            ? /^SSR_SSENRL_(?:CART|TERM)$/i.test(v)
            : /^action$/i.test(k)
              ? /^A$/i.test(v)
              : !/^(?:cmd|icaction|redirect)$/i.test(k),
        )
      )
    } catch {
      return false
    }
  }
  function backCandidate(e) {
    if (!enabled(e) || e.hasAttribute('download') || /^(?:_blank|_new)$/i.test(attr(e, 'target')))
      return false
    const raw = attr(e, 'href')
    if (raw && !/^(?:#|javascript:)/i.test(raw) && !directCart(e)) return false
    return !/(?:^|[_.$])(?:DELETE|REMOVE|DROP|SWAP|SUBMIT|FINISH|LOGOUT|ADDTOLIST\d*|VIEW_STAT_RPT|PB_SELECT)(?:[_.$]|$)|DERIVED_REGFRM1_LINK_ADD_ENRL/i.test(
      [id(e), raw, attr(e, 'onclick')].join('$'),
    )
  }
  const backLinks = ctl.filter(
    (e) =>
      backLabel.test(returnLabel(e)) ||
      (pref(e, 'CLASS_SRCH_WRK2_SSR_PB_CLOSE') && cartHeading && /^(?:return|返回)$/i.test(returnLabel(e))),
  )
  const tabLinks = ctl.filter(
    (e) => tabLabel.test(returnLabel(e)) && (pref(e, 'DERIVED_SSS_CRT_LINK_ADD_ENRL') || directCart(e)),
  )
  // Prefer the specific wizard link. Footer tabs, global navigation, and Enroll are different actions.
  // Search results repeat the wizard action above and below the list.
  const repeatedBack =
    backLinks.length > 1 &&
    backLinks.every(
      (e) =>
        pref(e, 'CLASS_SRCH_WRK2_SSR_PB_CLOSE') &&
        backCandidate(e) &&
        returnLabel(e) === returnLabel(backLinks[0]),
    )
  const returnTarget = repeatedBack ? backLinks[0] : unique(backLinks.length ? backLinks : tabLinks)
  const returnCart = returnTarget && backCandidate(returnTarget) ? returnTarget : null
  const resultNodes = els('[id^="DERIVED_CLSRCH_SSR_CLASSNAME_LONG$"]').filter(
    (e) => !id(e).includes('$span$') || !e.querySelector('[id^="DERIVED_CLSRCH_SSR_CLASSNAME_LONG$"]'),
  )
  const regGrid = els(
    '[id^="SSR_REGFORM_VW$scroll$"],[id^="win0divSSR_REGFORM_VW$"],[id^="trSSR_REGFORM_VW$"]',
  )
  const validationGrids = els('table[id^="SSR_REGFORM_VR$scroll$"]')
  const cNames = els('[id^="P_CLASS_NAME$"]').filter((e) => !e.querySelector('[id^="P_CLASS_NAME$"]'))
  const relatedTables = els('table[id^="SSR_CLS_TBL_R"][id*="$scroll$"]')
  const relRadios = fields.filter((e) => e.type === 'radio' && /^SSR_CLS_TBL_R\d+\$/.test(id(e) || e.name))
  const rootOpts = els('[id^="DERIVED_CLS_DTL_"],[id^="SSR_CLS_DTL_WRK_"]')
  const resultCountPrompt = els('[id^="DERIVED_SSE_DSP_SSR_MSG_TEXT"]').filter((e) =>
    /^(?:your search will return over 50 classes[,.]?\s*would you like to continue\??|(?:您的|你的)?搜索将返回超过\s*50\s*个?班级[,。 ]*(?:是否|您是否|您想要|要)继续(?:吗)?\??)$/i.test(
      text(e),
    ),
  )
  const expandSearch = control('#ICSave', null),
    cancelPrompt = control('#ICCancel', null)
  const allowLargeSearch =
    resultCountPrompt.length === 1 &&
    expandSearch &&
    cancelPrompt &&
    /^(?:ok|确定|确认)$/i.test(label(expandSearch)) &&
    /^(?:cancel|取消)$/i.test(label(cancelPrompt)) &&
    !/unsaved|discard|delete|未保存|放弃更改/i.test(txt) &&
    !cartNumber &&
    !finishCtl &&
    !nextCtl
  const explicitReport =
    /\b(?:Validation Results|Enrollment Results|Registration Results|View Results)\b|注册结果|查看验证结果|查看结果|验证结果/i.test(
      txt,
    ) &&
    !cartNumber &&
    !control('DERIVED_REGFRM1_SSR_VIEW_STAT_RPT') &&
    !termC &&
    !nextCtl
  if (allowLargeSearch) {
    page.type = 'largeSearch'
    page.controls.continueSearch = mark('continueSearch', expandSearch)
  } else if (termC && termRadios.length) {
    page.type = 'term'
    page.term = ''
    for (const [i, e] of termRadios.entries()) {
      const tr = row(e),
        termTxt = text(tr?.querySelector('[id^="TERM_CAR$"],[id^="TERM_VAL$"]')) || text(tr) || labels(e)
      const career = text(tr?.querySelector('[id^="CAREER$"]')) || ''
      page.terms.push({
        label: termTxt.slice(0, 110),
        career: career.slice(0, 80),
        toggle: input('term' + i, e),
      })
    }
    page.controls.go = mark('go', termC)
  } else if (finishCtl && /^(finish enrolling|完成注册|完成选课)$/i.test(label(finishCtl))) {
    page.type = 'final'
    page.controls.finish = mark('finish', finishCtl)
  } else if (relatedTables.length || relRadios.length) {
    page.type = 'related'
    const buckets = new Map()
    const radios = relRadios.length ? relRadios : relatedTables.flatMap((t) => els('input[type=radio]', t))
    for (const [i, e] of radios.entries()) {
      let tr = row(e)
      if (!tr) continue
      for (
        let a = 0;
        a < 3 &&
        !tr.querySelector('[id*="_RELATE_CLASS_NBR$"]') &&
        tr.parentElement?.closest('tr') &&
        tr.parentElement.closest('tr').querySelectorAll('input[type=radio]').length === 1;
        a++
      )
        tr = tr.parentElement.closest('tr')
      const t = tr.closest('table[id^="SSR_CLS_TBL_R"]') || tr.closest('table')
      const prefix = (id(t) || e.name || id(e)).split('$')[0]
      const info = normalize(text(t?.parentElement?.parentElement) || text(t))
        .split(/(?:(?:CLASS|班级)\s*(?:NBR|编号|号)|\d{1,3}\s*-\s*\d+\s*\/)/i)[0]
        .slice(0, 180)
      let group = buckets.get(prefix)
      if (!group) {
        group = { label: info, optional: /optional|可选|非必需/i.test(info), rows: [] }
        buckets.set(prefix, group)
      }
      const nbr =
        numVal(text(tr.querySelector('[id*="_RELATE_CLASS_NBR$"],[id*="_CLASS_NBR$"]'))) ||
        text(tr).match(/\(\s*(\d{1,5})\s*\)/)?.[1] ||
        ''
      const section = extractSec(
        text(
          tr.querySelector(
            '[id*="CLASS_SECTION"],[id*="CLASS_SECT"],[id*="RELATE_CLASS_SEC"],[id^="R1_SECTION$"],[id^="R2_SECTION$"],[id^="R3_SECTION$"]',
          ),
        ) || text(tr),
      )
      const status =
        els('img', tr)
          .map((x) => normalize(x.alt || x.title))
          .find((x) => /^(?:open|closed|full|wait.?list|已满|关闭|开放|候补|等候)$/i.test(x)) || ''
      group.rows.push({ nbr, section, status, toggle: input('related' + i, e) })
    }
    page.related = Array.from(buckets.values())
    if (nextCtl) page.controls.next = mark('next', nextCtl)
  } else if (
    (nextCtl &&
      (rootOpts.length ||
        /enrollment preferences|select class to add|wait list if|注册首选项|注册偏好|添加到购物车|选择要添加|选择要增加|选课首选项|注册优先|加入购物车/i.test(
          txt,
        ))) ||
    (!nextCtl &&
      !cartNumber &&
      !resultNodes.length &&
      !searchSub &&
      rootOpts.length &&
      /class detail|enrollment preferences|课程详细|班级详细|注册首选项/i.test(txt))
  ) {
    page.type = nextCtl ? 'options' : 'detail'
    if (nextCtl) page.controls.next = mark('next', nextCtl)
    const wait =
      field('DERIVED_CLS_DTL_SSR_WAIT_LIST', /wait\s*list|等候|等待列表|候补/i, 'input[type=checkbox]') ||
      unique(fields.filter((e) => e.type === 'checkbox' && /WAIT_LIST|WAITLIST/i.test(id(e))))
    page.wait = input('wait', wait)
    page.required = fields.filter(
      (e) =>
        enabled(e) && e !== wait && e.required && !e.value && e.type !== 'radio' && e.type !== 'checkbox',
    ).length
  } else if (resultNodes.length) {
    page.type = 'results'
    addControl('modify', 'CLASS_SRCH_WRK2_SSR_PB_MODIFY', /^(?:Modify Search|修改搜索|修改搜尋)$/i)
    const headings = els('[id^="DERIVED_CLSRCH_DESCR200$"]').filter((e) => text(e))
    for (const [i, n] of resultNodes.entries()) {
      const suf = id(n).split('$').pop(),
        v = upper(text(n))
      const m = v.match(/^([A-Z0-9]{1,8})\s*(?:-\s*([^()]{1,18}))?\s*\(\s*(\d{1,5})\s*\)/)
      const head = headings.filter((h) => h.compareDocumentPosition(n) & 4).pop()
      const h = upper(text(head)).match(/^([A-Z]{2,6})\s*(\d{3,5}[A-Z]{0,2})(?![A-Z0-9])/)
      const full = parseClass(v)
      const code = h ? h[1] + h[2] : full?.code || ''
      const button =
        ctl.find((e) => id(e) === 'CLASS_SRCH_WRK2_SSR_PB_SELECT$' + suf) ||
        control(
          '',
          /^(?:Select Class|Select|选择课程|选择班级)$/i,
          ctl.filter((e) => row(n) && row(n) === row(e)),
        )
      const status = byId('win0divDERIVED_CLSRCH_SSR_STATUS_LONG$' + suf)
      const st = status?.querySelector('img')?.alt || text(status)
      const listing = {
        code,
        section: m?.[1] || full?.section || '',
        nbr: m ? String(+m[3]) : full?.nbr || '',
        kind: m?.[2] || '',
        status: normalize(st),
        key: mark('pick' + i, button),
      }
      if (command?.planning || command?.checkTeachers === true) {
        listing.label = text(head)
          .replace(/^[A-Z]{2,6}\s*\d{3,5}[A-Z]{0,2}\s*[-:]?\s*/i, '')
          .slice(0, 128)
        // Meeting indices are global to the result set. Scope by the class grid,
        // then pair each date and room with that meeting's own index.
        const table = byId('SSR_CLSRCH_MTG1$scroll$' + suf)
        listing.meetings = []
        if (table && visible(table)) {
          const nodes = els('[id^="MTG_DAYTIME$"]', table).filter(
            (e) => !e.querySelector('[id^="MTG_DAYTIME$"]'),
          )
          for (const time of nodes) {
            const ix = id(time).split('$').pop()
            const get = (key) => {
              const e = byId(key + '$' + ix)
              if (!e || !table.contains(e) || !visible(e)) return ''
              if (key === 'MTG_INSTR') {
                // Keep line breaks between co-instructors. Never match a truncated name.
                const raw = (e.innerText || '')
                  .split(/[\r\n]+/)
                  .map(normalize)
                  .filter(Boolean)
                  .join('\n')
                return raw.length <= 512 ? raw : ''
              }
              return text(e).slice(0, 120)
            }
            listing.meetings.push({
              time: text(time).slice(0, 120),
              room: get('MTG_ROOM'),
              period: get('MTG_TOPIC'),
              teacher: get('MTG_INSTR'),
            })
          }
        }
      }
      page.results.push(listing)
    }
  } else if (
    (searchSub && searchButton) ||
    (!cartNumber &&
      !regGrid.length &&
      !cNames.length &&
      searchHeading &&
      cartHeading &&
      (searchButton || backLinks.length))
  ) {
    page.type = 'search'
    page.search = {
      subject: input('subject', searchSub),
      term: input('searchTerm', termSelect),
      career: input(
        'career',
        field('SSR_CLSRCH_WRK_ACAD_CAREER', /Course Career|学业层次|课程层次/i, 'select'),
      ),
      number: input(
        'catalog',
        field(
          'SSR_CLSRCH_WRK_CATALOG_NBR',
          /Course Number|Catalog Nbr|课程编号|目录号/i,
          'input[type=text],input:not([type])',
        ),
      ),
      op: input('op', field('SSR_CLSRCH_WRK_SSR_EXACT_MATCH1', null, 'select')),
      openOnly: input(
        'openOnly',
        field(
          'SSR_CLSRCH_WRK_SSR_OPEN_ONLY',
          /open classes only|只显示开放|仅显示开放/i,
          'input[type=checkbox]',
        ),
      ),
    }
    if (searchButton) page.controls.search = mark('search', searchButton)
  } else if (validationGrids.length && !cartNumber && !regGrid.length && !nextCtl && !finishCtl) {
    // CUHK(SZ) Validate returns one row per course, sorted independently of
    // the cart. The status legend above the table is not an individual result.
    page.type = 'report'
    page.validation = []
    page.incomplete = validationGrids.length !== 1
    const grid = validationGrids[0]
    const rows = Array.from(grid.rows).filter((r) => visible(r) && r.id.startsWith('trSSR_REGFORM_VR$'))
    if (
      !rows.length ||
      Array.from(grid.rows).some(
        (r) =>
          visible(r) &&
          !rows.includes(r) &&
          Array.from(r.cells).some((e) => e.tagName === 'TD') &&
          /\b[A-Z]{2,6}\s*\d{3,5}[A-Z]{0,2}\b/i.test(text(r)),
      )
    )
      page.incomplete = true
    const seen = new Set()
    for (const tr of rows) {
      const cells = Array.from(tr.cells).filter(visible)
      const m = upper(text(cells[0])).match(/^([A-Z]{2,6})\s*(\d{3,5}[A-Z]{0,2})$/)
      if (cells.length !== 3 || !m) {
        page.incomplete = true
        continue
      }
      const code = m[1] + m[2]
      if (seen.has(code)) page.incomplete = true
      seen.add(code)
      const message = text(cells[1]).slice(0, 500)
      const status = normalize(
        [text(cells[2]), ...els('img', cells[2]).map((x) => x.alt || x.title || attr(x, 'aria-label'))].join(
          ' ',
        ),
      )
      const fail =
        /\b(?:error|failed|failure|invalid|unsuccessful|not met|ineligible|cannot|not eligible|not valid|conflict)\b|失败|错误|不满足|不符合|不通过|未通过|冲突/i.test(
          status + ' ' + message,
        )
      const ok =
        /^(?:ok to add|可以添加|可以加入|允许添加|验证通过|可添加)[.。!]?$/i.test(message) &&
        (!status ||
          /^(?:success|ok|成功|通过|验证通过)(?:\s+(?:success|ok|成功|通过|验证通过))*$/i.test(status))
      page.validation.push({ code, message, state: fail ? 'bad' : ok ? 'ok' : '' })
    }
    page.codes = [...seen]
  } else if (explicitReport) {
    page.type = 'report'
  } else if (cartNumber || regGrid.length || cNames.length || control('DERIVED_REGFRM1_SSR_PB_SRCH')) {
    page.type = 'cart'
    page.entry = input('entry', cartNumber)
    page.inlineCaptcha = inlineCaptcha.has(d)
    addControl('enter', 'DERIVED_REGFRM1_SSR_PB_ADDTOLIST2', /^(?:Enter|输入|确定|添加)$/i)
    addControl('find', 'DERIVED_REGFRM1_SSR_PB_SRCH', /^(?:Search|搜索|查找课程)$/i)
    addControl('validate', 'DERIVED_REGFRM1_SSR_VIEW_STAT_RPT', /^(?:Validate|验证)$/i)
    if (!page.inlineCaptcha)
      addControl(
        'enroll',
        'DERIVED_REGFRM1_LINK_ADD_ENRL',
        /^(?:Enroll|注册|选课|Proceed to Step 2 of 3|转到第 2 步,共 3 步)$/i,
      )
    addControl('changeTerm', 'DERIVED_SSS_SCT_SSS_TERM_LINK', /^(?:Change Term|更改学期|更换学期)$/i)
    page.findBy = input('findBy', field('DERIVED_REGFRM1_SSR_CLS_SRCH_TYPE', null, 'select'))
    const choices = fields.filter((e) => e.type === 'radio' && pref(e, 'DERIVED_REGFRM1_SSR_CLS_SRCH_TYPE'))
    if (choices.length)
      page.classSearch = input(
        'classSearch',
        unique(
          choices.filter(
            (e) =>
              /^(?:class search|课程搜索|搜索课程|搜索班级|班级搜索|搜尋班級)$/i.test(normalize(labels(e))) ||
              Array.from(e.labels || []).some((l) =>
                /^(?:class search|课程搜索|搜索课程|搜索班级|班级搜索|搜尋班級)$/i.test(text(l)),
              ),
          ),
        ),
      )
    let extra = new Set([
      ...regGrid.flatMap((g) => els('input[type=checkbox]', g)),
      ...els('input[type=checkbox][id^="P_SELECT$"]'),
    ])
    const anchors = cNames.length
      ? cNames
      : regGrid
          .flatMap((g) => els('tr', g))
          .filter(
            (r) =>
              r.querySelectorAll('input[type=checkbox]').length === 1 &&
              r.querySelector('input[type=checkbox]')?.closest('tr') === r &&
              parseClass(text(r)),
          )
    const seen = new Set()
    let unknownRows = 0
    for (const [i, n] of anchors.entries()) {
      let tr = n.tagName === 'TR' ? n : row(n)
      for (
        let j = 0;
        j < 3 &&
        tr &&
        !tr.querySelector('input[type=checkbox]') &&
        tr.parentElement?.closest('tr')?.querySelectorAll('input[type=checkbox]').length === 1;
        j++
      )
        tr = tr.parentElement.closest('tr')
      if (!tr || seen.has(tr)) continue
      seen.add(tr)
      const line = text(n),
        o = parseClass(line) || parseClass(text(tr))
      if (
        !o &&
        !tr.querySelector('input[type=checkbox]') &&
        /no classes|no courses|no items|shopping cart is empty|购物车为空|购物车中没有|无课程/i.test(text(tr))
      )
        continue
      if (!o) {
        unknownRows++
        continue
      }
      const suffix = id(n).split('$').pop()
      const indexed = [byId('P_SELECT$' + suffix), byId('P_SELECT$chk$' + suffix)].find(
        (e) => e?.type === 'checkbox' && visible(e),
      )
      const local = unique(els('input[type=checkbox]', tr))
      if (indexed && local && indexed !== local) {
        unknownRows++
        continue
      }
      const box = indexed || local
      if (box) extra.delete(box)
      const view = byId('P_VIEWRESULT$' + suffix) || tr.querySelector('[id^="P_VIEWRESULT$"]')
      const valInfo = [
        text(view),
        view?.title,
        ...els('img', tr).map((e) => [e.alt, e.title].join(' ')),
        text(tr.querySelector('[id*="VALIDAT"],[id*="SSR_MSG"],[id*="STATUS_DESCR"]')),
      ].join(' ')
      const message = normalize(valInfo).slice(0, 210)
      const bad =
        /not (?:valid|met|satisfied)|fail|error|invalid|unsuccessful|cannot|conflict|ineligible|not eligible|不满足|不符合|失败|错误|不通过|冲突|未通过|未满足|[×✗✘❌]|(?:^|\s)X(?:$|\s)/i.test(
          message,
        )
      const ok =
        !bad &&
        /(?:^|\s)(?:OK|Success(?:ful)?|Validated|Pass(?:ed)?|Valid|check mark|eligible)(?=\s|[.!]|$)|验证通过|已通过|成功|符合注册条件|满足注册条件|[√✓✔✅]/i.test(
          message,
        )
      const link = ctl.find(
        (e) =>
          id(e) === 'P_CLASS_NAME$' + suffix &&
          (e.hasAttribute('href') || e.onclick) &&
          e.closest('tr') === n.closest('tr') &&
          parseClass(text(e))?.nbr === o.nbr,
      )
      if (!box && /^(?:T|P|LA|LAB|B)\d/.test(o.section)) {
        // A tutorial or lab is a separate, non-selectable line below its lecture.
        const main = page.cart.at(-1)
        if (
          !main?.toggle ||
          main.code !== o.code ||
          main.linkedClasses.some((x) => x.nbr === o.nbr || x.section === o.section)
        ) {
          unknownRows++
          continue
        }
        main.linkedClasses.push(o)
        continue
      }
      page.cart.push({
        ...o,
        linkedClasses: [],
        parts: normalize(line).slice(0, 160),
        detail: mark('detail' + i, link),
        toggle: input('cart' + i, box),
        state: bad ? 'bad' : ok ? 'ok' : '',
        message,
      })
    }
    page.extra = Array.from(extra).filter((e) => e.checked).length
    page.incomplete =
      unknownRows > 0 ||
      page.cart.some((x) => !x.nbr) ||
      extra.size > 0 ||
      (!regGrid.length &&
        !cNames.length &&
        !/shopping cart is empty|购物车为空|购物车中没有|no classes in/i.test(txt))
  } else if (
    /validation results|view results|验证结果|view status report|查看结果|registration results|注册结果/i.test(
      txt,
    )
  ) {
    page.type = 'report'
  } else if (/^(?:.*?)(?:add classes|选课|注册|加入购物车|enroll)/i.test(txt) && failure) page.type = 'error'
  if (['search', 'results'].includes(page.type)) {
    if (returnCart) {
      page.controls.returnCart = mark('returnCart', returnCart)
      page.returnVia = backLinks.length ? 'link' : 'tab'
    } else page.returnVia = backLinks.length + tabLinks.length ? 'ambiguous' : 'missing'
  }
  if (inlineCaptcha.size && !page.inlineCaptcha) return { type: 'challenge' }
  if (['cart', 'results', 'related'].includes(page.type)) {
    const gridType =
      page.type === 'cart'
        ? /^SSR_REGFORM_VW/i
        : page.type === 'related'
          ? /^SSR_CLS_TBL_R/i
          : /^\$ICField|^SSR_CLSRCH|^CLASS_SRCH/
    const viewAll = ctl.find(
      (e) =>
        enabled(e) &&
        gridType.test(id(e)) &&
        /\$[fh]viewall\$/i.test(id(e)) &&
        !/view \d|查看\s*\d/i.test(label(e)),
    )
    if (viewAll) page.controls.all = mark('all', viewAll)
    page.partial = els('.PSGRIDCOUNTER,.ps_grid-counter').some((e) => {
      const a = text(e).match(/(\d+)\s*[-至]\s*(\d+)\s*(?:of|\/|共)\s*(\d+)/i)
      return (
        a &&
        (+a[1] !== 1 || +a[2] < +a[3]) &&
        (!e.closest('table[id*="$scroll$"]') || gridType.test(id(e.closest('table[id*="$scroll$"]'))))
      )
    })
  }
  if (!page.validation && ['related', 'options', 'detail', 'final', 'report'].includes(page.type)) {
    const details = els(
      '[id*="DESCR200"],[id*="CLASSNAME"],[id*="CLASS_NAME"],[id*="CLASS_NBR"],[id*="CLASS_SECTION"],[id*="CRSE_ID"],[id*="DESCR100"],[id*="CLASS_DESCR"],[id*="CRSE_NAME"],[id*="CLASS_SECT"],[id*="CLASSNAME_LONG"],[id*="CLS_NAME"],h1,h2,h3,.PAGROUPDIVIDER,.SSSKEYTEXT,.PSGROUPBOXLABEL,[id^="P_CLASS_NAME"],.PSLEVEL1GRIDCOLUMNHDR,.SSSHYPERLINKBOLD',
    )
    const pieces = details
      .filter((e) => !e.closest('table[id^="SSR_CLS_TBL_R"]') && text(e).length <= 260)
      .map(text)
    const body = upper(txt)
    const extractCodes = (s) =>
      [...s.matchAll(/(?:^|[^A-Z0-9])([A-Z]{2,6})\s*-?\s*(\d{4}[A-Z]{0,2})(?![A-Z0-9])/g)]
        .filter(
          (m) =>
            !/^(?:CLASS|NBR|NUM|ROOM|TERM|CODE|PAGE|WEEK|DATE|AY|YEAR|FALL|TIME|BLDG|SPRING|BLOCK|SECTION|SEC|COURSE|SYS|SIS|RM|OF|AT|FROM|TO|FOR|IS|SUMMER|SESSION|LEC|LAB|TUT|NO|ADD|THE|ID|YOU|NUMBER)$/.test(
              m[1],
            ),
        )
        .map((m) => m[1] + m[2])
    const isDetail = ['related', 'options', 'detail'].includes(page.type)
    const courseHeading = (s) => {
      const m = upper(s).match(/^([A-Z]{2,6})\s*-?\s*(\d{3,5}[A-Z]{0,2})(?=\s*(?:-|$|\(|:))/)
      if (
        !m ||
        /^(?:TERM|CLASS|NBR|NUMBER|SESSION|STATUS|STAFF|ROOM|LECT|YEAR|COURSE|PAGE|TIME|DATE)$/.test(m[1])
      )
        return ''
      return m[1] + m[2]
    }
    // Read the course heading in its own element. Flattening a PeopleSoft table
    // joins the instructor in one row to the class number in the next row.
    // Requisite courses and meeting dates also belong to other fields.
    const descriptions = els(
      '[id^="DERIVED_CLS_DTL_DESCR"],[id^="DERIVED_REGFRM1_DESCR"],[id^="SSR_CLS_DTL_WRK_CLASS_NAME"],[id^="DERIVED_CLS_DTL_CLASS_NAME"],[id^="DERIVED_CLSRCH_DESCR200"],[id^="DERIVED_CLS_DTL_SSR_CLASSNAME"],[id^="P_CLASS_NAME$"]',
    ).filter(
      (e) => !e.closest('table[id^="SSR_CLS_TBL_R"]') && !e.querySelector('table') && text(e).length <= 260,
    )
    let codes = isDetail
      ? descriptions.map((e) => courseHeading(text(e))).filter(Boolean)
      : pieces.flatMap((s) => extractCodes(upper(s)))
    if (isDetail && !codes.length) {
      const headingLines = String(d.body.innerText || '')
        .split(/\n|\t/)
        .map(normalize)
      for (const line of headingLines) {
        if (
          /^(?:prerequisite|requisites|enrollment requirements|lecture selected|select tutorial|meeting information|先修课|注册要求|授课班|讲课班)/i.test(
            line,
          )
        )
          break
        if (!/^[A-Z]{2,6}\s*-?\s*\d{3,5}[A-Z]{0,2}\s+-\s+\S/i.test(line)) continue
        const code = courseHeading(line)
        if (code) {
          codes.push(code)
          break
        }
      }
    }
    page.codes = [...new Set(codes)].slice(0, 30)
    const sections = isDetail ? [] : pieces.map(extractSec).filter(Boolean)
    if (isDetail) {
      for (const e of els(
        '[id^="DERIVED_CLS_DTL_CLASS_SECTION"],[id^="SSR_CLS_DTL_WRK_CLASS_SECTION"],[id^="DERIVED_CLS_DTL_SSR_CLASSNAME"],[id^="SSR_CLS_DTL_WRK_CLASS_NAME"],[id^="DERIVED_CLS_DTL_CLASS_NAME"],[id^="DERIVED_CLS_DTL_DESCR"]',
      )) {
        if (e.closest('table[id^="SSR_CLS_TBL_R"]') || e.querySelector('table')) continue
        const s = extractSec(text(e))
        if (s) sections.push(s)
      }
      const selected = body.match(
        /(?:LECTURE SELECTED|SELECTED LECTURE|已选择讲课班|选定的讲课班)\s*[:：]?\s*(?:SECTION\s*)?([A-Z]{1,4}\d{1,3}[A-Z]?)(?![A-Z0-9])/,
      )
      if (selected) sections.push(selected[1])
    }
    const nums = details
      .filter((e) => /CLASS_NBR/.test(id(e)) && !e.closest('table[id^="SSR_CLS_TBL_R"]'))
      .map((e) => numVal(text(e)))
      .filter(Boolean)
    for (const m of body.matchAll(
      /(?:^|[^A-Z0-9])([A-Z]{1,4}\d{1,3}[A-Z]?)(?:\s*-\s*(?:LEC|LAB|TUT|PRA|SEM|DIS|讲课|指导教学|实验))?\s*\(\s*(\d{1,5})\s*\)/g,
    )) {
      sections.push(m[1])
      nums.push(String(+m[2]))
    }
    for (const m of body.matchAll(
      /(?:CLASS\s*(?:NBR|NO\.?|NUMBER)|班级班号|班号|班级编号)\s*[:#]?\s*(\d{1,5})(?!\d)/g,
    ))
      nums.push(String(+m[1]))
    if (!isDetail)
      for (const m of body.matchAll(
        /(?:^|[^A-Z0-9])((?:L|T|P|B|LA|LAB)\d{1,3}[A-Z]?)(?=\s*-\s*(?:LEC|TUT|LAB)|[\s(),]|$)/g,
      ))
        sections.push(m[1])
    page.sections = [...new Set(sections)].slice(0, 50)
    page.numbers = [...new Set(nums)].slice(0, 50)
    const seen = new Set()
    for (const e of els('tr,[role=row],[id^="P_CLASS_NAME$"]')) {
      const s = text(e)
      if (s.length > 580 || e.querySelector('tr')) continue
      const o = parseClass(s)
      if (!o || seen.has(o.nbr)) continue
      seen.add(o.nbr)
      const status = normalize(
        s +
          ' ' +
          els('img', e)
            .map((x) => [x.alt, x.title].join(' '))
            .join(' '),
      ).slice(0, 430)
      page.identities.push({ ...o, status })
    }
    for (const m of body.matchAll(
      /\b([A-Z]{2,6})\s*(\d{4}[A-Z]{0,2})\s*[- ]\s*([A-Z]{0,4}\d{1,3}[A-Z]?)\s*(?:-\s*[A-Z]{2,5})?\s*\(\s*(\d{1,5})\s*\)/g,
    )) {
      const nbr = String(+m[4])
      if (!seen.has(nbr)) {
        page.identities.push({ code: m[1] + m[2], section: m[3], nbr, status: '' })
        seen.add(nbr)
      }
    }
    if (isDetail) page.codes = [...new Set([...page.codes, ...page.identities.map((x) => x.code)])]
  }
  if (failure && !['report', 'cart'].includes(page.type)) {
    page.failure = normalize(failure).slice(0, 250)
  }
  if (!page.failure && page.type === 'unknown' && errorRe.test(txt))
    page.failure = normalize(
      txt.match(
        /[^.!?。\n]{0,40}(?:no valid enrollment|not authorized|session expired|未开放|无法使用|未开始|没有有效|无权)[^.!?。\n]{0,100}/i,
      )?.[0] || 'SIS 未显示可用的选课页面。',
    )
  if (page.type === 'unknown')
    page.notes = [
      ...new Set(
        els('input[id],a[id],button[id],select[id]')
          .map((e) => id(e).split('$')[0])
          .filter((x) => /^(?:SSR_|CLASS_|DERIVED_|P_|CUSZ_)[A-Z0-9_]{2,70}$/.test(x)),
      ),
    ].slice(0, 22)
  if (page.type === 'cart') {
    // Only a newly rendered shopping-cart grid can confirm identical validation results.
    const token = Symbol.for('kexu.lastValidation')
    const tracker = d[token] || (d[token] = { revision: 0, grid: null })
    if (tracker.grid && !tracker.grid.isConnected) {
      tracker.grid = null
      tracker.revision++
    }
    page.renderId = String(d.defaultView.performance.timeOrigin) + '/' + tracker.revision
  }
  const snapshot = JSON.stringify(page)
  let hash = 0
  for (let i = 0; i < snapshot.length; i++) hash = (Math.imul(hash, 31) + snapshot.charCodeAt(i)) | 0
  page.stamp = page.type + '_' + snapshot.length + '_' + hash
  if (!command || command.op === 'scan') return page
  if (command.op !== 'act' || !eventMap.has(command.key) || command.stamp !== page.stamp)
    return { error: 'stale' }
  const { e, kind } = eventMap.get(command.key)
  if (!enabled(e) || !visible(e) || !e.isConnected) return { error: 'stale' }
  const value = String(command.value ?? '')
  if (command.key === 'finish' || command.key === 'enroll') return { error: 'guard' }
  const win = d.defaultView
  const fire = (name) => e.dispatchEvent(new win.Event(name, { bubbles: true }))
  if (kind === 'check') {
    if (typeof command.value !== 'boolean' || (e.type === 'radio' && !command.value))
      return { error: 'guard' }
    if (!!e.checked !== command.value) e.click()
  } else if (kind === 'select') {
    if (!Array.from(e.options).some((o) => !o.disabled && o.value === value)) return { error: 'option' }
    if (e.value !== value) {
      e.focus()
      e.value = value
      fire('input')
      fire('change')
      e.blur()
    }
  } else if (kind === 'write') {
    if (!/^(?:[0-9]{1,5}[A-Z]{0,2}|[A-Z]{2,6})$/.test(value) || e.readOnly) return { error: 'value' }
    if (e.value !== value) {
      e.focus()
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(e, value)
      fire('input')
      fire('change')
      e.blur()
    }
  } else {
    if (kind !== 'click') return { error: 'guard' }
    if (command.key === 'validate')
      d[Symbol.for('kexu.lastValidation')].grid = cNames[0] || regGrid[0] || null
    e.click()
  }
  return { ok: true }
}
