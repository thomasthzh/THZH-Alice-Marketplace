// In-process only. The caller supplies an interactive browser. No stored
// cookies, raw network requests, enrollment or unattended retry on writes.
import { kind } from './schedule.mjs'
import * as T from './teachers.mjs'
import * as P from './plan.mjs'
const sleep = (n) => new Promise((r) => setTimeout(r, n))
class Halt extends Error {
  constructor(reason, kind = 'halt') {
    super(reason)
    this.kind = kind
  }
}
class Skip extends Error {}
const parts = (x) => [x.code, x.section, x.nbr && '(' + x.nbr + ')'].filter(Boolean).join(' ')
const names = { tut: '辅导班', lab: '实验班' }
const exact = (a, b) => ['nbr', 'code', 'section'].every((k) => !a[k] || a[k] === b[k])
// Only a complete course + section identifies the requested class independently
// of a term-specific number. Never infer a different section from a stale number.
const requestedClass = (o) => (o.code && o.section ? { ...o, nbr: '' } : o)
const correction = (o, actual) =>
  o.nbr && actual?.nbr && o.nbr !== actual.nbr ? '本学期班号 ' + actual.nbr + '，原表 ' + o.nbr + '。' : ''
const has = (v, s) => (' ' + P.up(s) + ' ').split(/[^A-Z0-9]+/).includes(P.up(v))
const linkedInfo = (row, plan) => {
  const actual = {},
    classes = row.linkedClasses || []
  let confirmed = true
  for (const k of ['tut', 'lab']) {
    const entries = classes.filter((a) => /^T\d/.test(a.section) === (k === 'tut'))
    const v = plan[k]
    if (!entries.length) {
      if (v && !has(v, row.parts)) confirmed = false
      continue
    }
    const r = entries[0]
    if (
      entries.length !== 1 ||
      r.code !== row.code ||
      (v && ![r.section, r.nbr].includes(v)) ||
      (plan[k + 'Nbr'] && r.nbr !== plan[k + 'Nbr']) ||
      (plan[k + 'Section'] && r.section !== plan[k + 'Section'])
    )
      confirmed = false
    else {
      actual[k] = r.section
      actual[k + 'Nbr'] = r.nbr
    }
  }
  return { confirmed, actual }
}
const groupKind = (g) => {
  const values = g.rows.map((x) => x.section).filter(Boolean)
  if (values.length && values.every((v) => /^(?:P|LA|LAB|B)\d/.test(v))) return 'lab'
  if (values.length && values.every((v) => /^T/.test(v))) return 'tut'
  if (/laboratory|实验|practical|\blab\b/i.test(g.label)) return 'lab'
  if (/tutorial|指导教学|习题|辅导|\btut\b/i.test(g.label)) return 'tut'
  return ''
}
const isPrimary = (x) =>
  !/TUT|LAB|PRA|辅导|指导教学|实验/i.test(x.kind || '') && !/^(?:T|P|LA|B|LAB)\d/.test(x.section || '')
function statusOf(line) {
  const s = P.clean(line)
  if (
    /not (?:eligible|valid|satisfied|successful|enrolled)|ineligible|cannot|conflict|invalid|failure|failed|\berror\b|无法|失败|错误|未能|不满足|不符合|不通过|未通过|冲突|[×✗✘]/i.test(
      s,
    )
  )
    return 'bad'
  if (/wait.?listed|on (?:the )?wait.?list|已加入等候|进入候补/i.test(s)) return 'wait'
  if (
    /validated|eligible to enroll|success(?:ful)?|passed|^\s*ok\s*$|通过|已满足|满足注册|成功|[√✓✔]/i.test(s)
  )
    return 'ok'
  return ''
}
export class CartTask {
  constructor(bridge, notify = () => {}, timing = {}) {
    this.bridge = bridge
    this.notify = notify
    this.timing = {
      pause: 380,
      poll: 290,
      pace: 640,
      timeout: 21000,
      login: 720000,
      challenge: 300000,
      ...timing,
    }
    this.abort = false
    this.mayCommit = false
    this.actionCount = 0
    this.states = []
    this.term = ''
    this.pickedTerm = ''
    this.termBound = false
    this.navCount = 0
  }
  stop() {
    this.abort = true
  }
  guard() {
    if (this.abort)
      throw new Halt(
        this.mayCommit
          ? '已停止后续操作。上一步已发出，请核对 SIS 的实际结果。'
          : '已停止。购物车里已有的课程会保留。',
        'stopped',
      )
  }
  send(k, data = {}) {
    this.notify(k, data)
  }
  stage(text, extra) {
    if (this.lastStage !== text) {
      this.lastStage = text
      this.send('stage', { text, ...extra })
    }
  }
  set(i, status, detail = '', match = null) {
    let st = this.states[i]
    st.status = status
    st.detail = detail
    if (match) st.actual = { ...st.actual, ...match }
    if (['existing', 'added'].includes(status)) st.inCart = true
    if (
      match?.nbr &&
      match?.code &&
      match?.section &&
      (!st.item.code || match.code === st.item.code) &&
      (!st.item.section || st.item.section === match.section)
    )
      st.resolved = true
    this.send('row', { index: i, ...st })
  }
  async rpc(op, data = {}) {
    this.guard()
    if (this.checkTeachers && ['scan', 'act'].includes(op)) data = { ...data, checkTeachers: true }
    let value = await this.bridge(op, data)
    this.guard()
    if (value?.error)
      throw new Halt(
        value.error === 'stale'
          ? 'SIS 页面已变化。请核对当前页面，再继续。'
          : 'SIS 停止了这次操作。' + String(value.error).slice(0, 150),
      )
    return value
  }
  async delay(ms) {
    if (ms <= 0) return
    let t = Date.now() + ms
    do {
      this.guard()
      await sleep(Math.max(1, Math.min(270, t - Date.now())))
    } while (Date.now() < t)
  }
  checkTerm(p) {
    const actual = P.term(p.term)
    if (p.type === 'term' || p.type === 'home') return
    if (actual && this.term && actual !== this.term)
      throw new Halt('SIS 当前是 ' + P.termName(actual) + '，与计划学期不符。已停止。')
    if (this.boundCareer && p.career && P.career(p.career) && P.career(p.career) !== this.boundCareer)
      throw new Halt('SIS 当前课程层次与课表不符。')
  }
  async read({
    accept = null,
    timeout,
    reason = 'SIS 页面未按预期更新。已停止，未重复点击。',
    allowTermMismatch = false,
    openingCart = false,
  } = {}) {
    const clock = this.timing
    let until = Date.now() + (timeout || clock.timeout),
      hold = '',
      holdUntil = 0,
      unknown = 0,
      homeCount = 0
    while (true) {
      this.guard()
      const p = (await this.rpc('scan')) || { type: 'busy' }
      if (['closed', 'network', 'expired', 'blocked', 'dialog'].includes(p.type)) {
        throw new Halt(
          p.message ||
            {
              closed: 'SIS 窗口已关闭。',
              network: 'SIS 无法加载。请检查网络或校园网连接。',
              expired: '学校登录已过期，请重新登录。',
              blocked: '已到达学校登录或购物车以外的页面。',
              dialog: '请先在 SIS 窗口处理弹出的提示。',
            }[p.type],
          p.type,
        )
      }
      if (p.type === 'login' || p.type === 'challenge') {
        if (hold !== p.type) {
          hold = p.type
          holdUntil = Date.now() + (p.type === 'login' ? clock.login : clock.challenge)
          this.stage(
            p.type === 'login'
              ? '等待在学校窗口完成登录，登录后自动继续'
              : '请在 SIS 窗口完成验证码，验证后自动继续',
            { attention: true },
          )
          this.send('attention', { type: p.type })
          await this.rpc('focus')
        }
        if (Date.now() > holdUntil) throw new Halt('等待校方验证超时。可以重新打开 SIS 后再继续。')
        await this.delay(Math.max(clock.poll, clock.pause) * 2)
        continue
      }
      if (hold) {
        until = Date.now() + (timeout || clock.timeout)
        hold = ''
        this.stage('校方页面已更新，正在重新核对')
      }
      if (p.type === 'home') {
        if (this.mayCommit) throw new Halt('SIS 跳回首页。上一步可能已经生效，请先核对结果。')
        if (++homeCount > 2) throw new Halt('登录后仍未到达购物车。请在 SIS 中打开「注册购物车」后继续。')
        await this.rpc('navigate')
        await this.delay(clock.pace)
        continue
      }
      if (p.type === 'unknown') {
        if (++unknown === 3) this.send('unknown', { ids: p.notes || [] })
        if (unknown >= 10)
          throw new Halt(p.failure || '无法识别当前 SIS 页面，未点击任何未知控件。请查看学校窗口。')
      } else unknown = 0
      if (p.type !== 'busy' && p.type !== 'unknown') {
        if (!allowTermMismatch) this.checkTerm(p)
        // A previous, unsuccessful search can leave an error banner on the search form.
        // It must never be mistaken for a failed add, or ignored during a new search.
        const previousSearch =
          openingCart &&
          ['search', 'results'].includes(p.type) &&
          p.controls?.returnCart &&
          /no (?:classes|results)|not returned any|search returns no|未返回|未找到|搜索没有/i.test(
            p.failure || '',
          )
        if (p.type === 'error' || (p.failure && !previousSearch)) {
          if (this.mayCommit) throw new Halt(p.failure || p.message || reason)
          throw new Skip(p.failure || p.message || 'SIS 返回错误。')
        }
        if (!accept || accept(p)) return p
      }
      if (Date.now() > until) throw new Halt(reason)
      await this.delay(clock.poll)
    }
  }
  async act(p, key, value, options = {}) {
    this.guard()
    if (!key || !p.stamp) throw new Halt('SIS 没有提供预期控件，操作已停止。')
    if (++this.actionCount > 440) throw new Halt('步骤超出单次课表的合理范围。已停止。')
    if (key === 'enroll' || key === 'finish') throw new Halt('市场插件不提交注册。')
    if (!options.allowTermMismatch) this.checkTerm(p)
    if (options.commit) this.mayCommit = true
    await this.rpc('act', { key, value, stamp: p.stamp })
    await this.delay(options.fast ? this.timing.pause : this.timing.pace)
    return this.read({
      accept: (q) => q.stamp !== p.stamp && (options.accept ? options.accept(q) : true),
      reason:
        options.reason ||
        (this.mayCommit ? 'SIS 未明确返回结果。请先核对购物车或课表，工具不会再次提交。' : undefined),
      allowTermMismatch: options.allowTermMismatch,
      openingCart: options.openingCart,
    })
  }
  async edit(p, field, value, identity) {
    if (!field || !field.key) throw new Skip('当前页面缺少' + identity + '，已跳过。')
    if (field.value === value) return p
    let q = await this.act(p, field.key, value, { fast: true })
    if (q.type !== p.type) throw new Halt('编辑' + identity + '时页面发生了意外跳转。')
    return q
  }
  async full(p) {
    for (let i = 0; p.partial && i < 5; i++) {
      if (!p.controls.all) throw new Skip('SIS 只显示了部分班次，无法确认唯一匹配。')
      p = await this.act(p, p.controls.all)
    }
    if (p.partial) throw new Skip('班级列表分页，未能一次核对全部班次。')
    return p
  }
  async chooseTerm(p) {
    const list = p.terms
      .map((x) => ({ ...x, term: P.term(x.label), level: P.career(x.career) }))
      .filter((x) => x.toggle?.key)
    this.send('choices', {
      terms: list.map((x) => ({ term: x.term, label: x.label, career: x.level || x.career })),
    })
    let hits = list.filter(
      (x) => x.term && (!this.term || x.term === this.term) && (!x.career || x.level === this.boundCareer),
    )
    if (hits.length !== 1 || (!this.term && list.some((x) => !x.term))) {
      const display = list
        .map((t) => t.label + ' ' + t.career)
        .join('，')
        .slice(0, 180)
      throw new Halt(
        (!this.term ? '请选择目标学期。' : '找不到唯一匹配的学期和课程层次。') +
          (display ? 'SIS 显示 ' + display : ''),
        'term',
      )
    }
    const hit = hits[0]
    this.term = hit.term
    this.stage('核对学期 · ' + P.termName(this.term))
    this.send('term', { term: this.term })
    if (!hit.toggle.value) p = await this.edit(p, hit.toggle, true, '目标学期')
    const selected = p.terms.filter((t) => t.toggle?.value)
    if (selected.length !== 1 || selected[0].label !== hit.label || selected[0].career !== hit.career)
      throw new Halt('选中的学期或课程层次与课表不一致。')
    p = await this.act(p, p.controls.go, undefined, { openingCart: true })
    this.pickedTerm = this.term
    return p
  }
  async returnFromSearch(p) {
    this.checkTerm(p)
    const label = p.type === 'results' ? '搜课结果页' : '搜课页'
    if (!p.controls.returnCart) {
      const why =
        p.returnVia === 'ambiguous' ? '无法确定唯一可用的返回链接' : '未找到「Return to Shopping Cart」'
      throw new Halt(
        'SIS 已登录，当前是' + label + '。' + why + '。请打开购物车列表后再启动，已保留课表。',
        'cart-link',
      )
    }
    const fromTerm = P.term(p.term)
    this.stage('SIS 已登录，正在从' + label + '返回购物车')
    const q = await this.act(p, p.controls.returnCart, undefined, {
      accept: (v) => !['search', 'results'].includes(v.type),
      reason: 'SIS 已登录，返回购物车后仍停在' + label + '。未重复点击，请核对学校窗口。',
    })
    if (fromTerm && P.term(q.term) && P.term(q.term) !== fromTerm)
      throw new Halt('返回购物车后学期发生变化，请核对目标学期。')
    return q
  }
  async openCart(first = false) {
    this.termBound = false
    this.pickedTerm = ''
    if (++this.navCount > this.states.length + 4) throw new Halt('页面多次返回首页，已停止。')
    this.stage(first ? '正在打开 SIS 注册购物车' : '正在重新核对购物车')
    await this.rpc(first ? 'open' : 'navigate')
    await this.delay(this.timing.pause)
    let p = await this.read({ allowTermMismatch: true, openingCart: true })
    let returned = false,
      changed = false,
      reopened = false
    for (let step = 0; step < 6; step++) {
      if (p.type === 'cart') {
        if (
          !returned &&
          !changed &&
          !this.pickedTerm &&
          this.term &&
          P.term(p.term) !== this.term &&
          p.controls.changeTerm
        ) {
          changed = true
          p = await this.act(p, p.controls.changeTerm, undefined, {
            allowTermMismatch: true,
            openingCart: true,
          })
          continue
        }
        break
      }
      if (p.type === 'term') {
        if (this.pickedTerm)
          throw new Halt('SIS 已登录，但返回购物车后再次要求选择学期。已停止，未重复操作。')
        p = await this.chooseTerm(p)
        continue
      }
      if (['search', 'results'].includes(p.type)) {
        this.checkTerm(p)
        if (returned) throw new Halt('SIS 已登录，购物车再次跳到了搜课页。已停止，未重复操作。')
        if (!p.controls.returnCart && p.returnVia === 'missing' && !reopened && !this.pickedTerm) {
          // A standalone search has no verified cart. Open the official cart once, never add blindly.
          reopened = true
          this.stage('SIS 已登录，正在从搜课页打开注册购物车')
          await this.rpc('navigate')
          await this.delay(this.timing.pause)
          p = await this.read({ openingCart: true })
          continue
        }
        returned = true
        p = await this.returnFromSearch(p)
        continue
      }
      break
    }
    if (p.type !== 'cart') {
      const where =
        {
          related: '关联班选择页',
          options: '选课偏好页',
          detail: '班级详情页',
          report: '结果页',
          final: '注册确认页',
        }[p.type] || '其他页面'
      throw new Halt('SIS 已登录，当前是' + where + '。请核对学校窗口并打开购物车列表。')
    }
    const actual = P.term(p.term)
    this.checkTerm(p)
    if (!actual && (!this.term || this.pickedTerm !== this.term))
      throw new Halt('无法核对 SIS 上的学期，已停止。')
    if (!this.term) {
      this.term = actual
      this.send('term', { term: this.term })
    }
    this.termBound = true
    return this.cartReady(await this.full(p))
  }
  cartReady(p) {
    if (p.type !== 'cart' || !this.termBound || !this.term) throw new Halt('购物车或目标学期无法确认。')
    this.checkTerm(p)
    if (p.partial || p.incomplete || p.cart.some((x) => !x.nbr || !x.code || !x.section))
      throw new Halt('SIS 购物车有未识别或未展开的行，未继续操作。')
    const numbers = p.cart.flatMap((x) => [x.nbr, ...(x.linkedClasses || []).map((y) => y.nbr)])
    if (new Set(numbers).size !== numbers.length) throw new Halt('SIS 有多个相同数字班号，未继续操作。')
    return p
  }
  matchCart(p, o) {
    this.cartReady(p)
    const desired = requestedClass(o)
    const candidates = p.cart.filter(
      (c) => (desired.nbr && desired.nbr === c.nbr) || (desired.code && desired.code === c.code),
    )
    const hits = candidates.filter((x) => exact(desired, x))
    if (hits.length === 1 && (o.nbr || o.section)) {
      const x = hits[0]
      const link = linkedInfo(x, o)
      return {
        row: { ...x, ...link.actual },
        linked: link.confirmed && (!o.wait || x.wait === true),
        conflict: !link.confirmed && !!x.linkedClasses?.length,
      }
    }
    if (candidates.length)
      throw new Skip('购物车已有 ' + candidates.map(parts).join('、') + '，与计划不完全一致。已保留原班次。')
    return null
  }
  async inspectExisting(p, old, o) {
    const row = old.row
    if (old.linked || old.conflict || !row.detail) return { p, confirmed: old.linked }
    this.stage('正在核对购物车中 ' + parts(row) + ' 的关联班')
    // A class-name link can open its existing preferences. Only read the page.
    // Never save over, swap or delete a course already in the cart.
    const detail = await this.act(p, row.detail, undefined, {
      reason: '课程详情没有打开，请核对 SIS 中已有的关联班。',
    })
    let confirmed = false
    if (['options', 'detail', 'related'].includes(detail.type)) {
      const identity = detail.identities.find((x) => exact(row, x))
      const same =
        !!identity ||
        (detail.codes.includes(row.code) &&
          detail.numbers.includes(row.nbr) &&
          detail.sections.includes(row.section))
      const linked = detail.related.flatMap((g) => g.rows.filter((x) => x.toggle?.value))
      const matched = (k) => {
        const v = o[k]
        if (!v) return true
        if (detail.type === 'related') return linked.some((x) => x.nbr === v || x.section === v)
        const shown = detail.identities.filter((x) => x.code === row.code && !isPrimary(x))
        return (
          shown.some((x) => x.nbr === v || x.section === v) ||
          detail.sections.includes(v) ||
          detail.numbers.includes(v)
        )
      }
      confirmed = same && matched('tut') && matched('lab') && (!o.wait || detail.wait?.value === true)
    }
    const fresh = await this.openCart()
    if (fresh.cart.length !== p.cart.length || p.cart.some((x) => !fresh.cart.some((y) => exact(x, y))))
      throw new Halt('核对关联班时购物车已发生变化，请查看 SIS。')
    return { p: fresh, confirmed }
  }
  async queryClasses(p, o) {
    const [_, subject, number] = P.codeRe.exec(o.code)
    if (p.type === 'cart') {
      if (!p.controls.find) throw new Skip('SIS 未显示搜课入口，无法核对当期班号。')
      if (p.findBy?.options) {
        const opt = p.findBy.options.find((a) => /^(?:class search|课程搜索|搜索课程)$/i.test(a[1]))
        if (opt) p = await this.edit(p, p.findBy, opt[0], '搜索类型')
      }
      if ('classSearch' in p && !p.classSearch?.value) {
        p = await this.edit(p, p.classSearch, true, 'Class Search 搜课选项')
        if (!p.classSearch?.value) throw new Skip('未能选择 Class Search，请检查搜课方式。')
      }
      p = await this.act(p, p.controls.find)
    }
    if (p.type === 'results' && p.controls.modify) p = await this.act(p, p.controls.modify)
    if (p.type !== 'search') throw new Skip('未进入课程搜索。')
    const choose = (f, test, title) => {
      if (!f?.options) throw new Skip('缺少' + title + '菜单。')
      const hits = f.options.filter(([v, t]) => test(P.up(v), P.up(t)))
      if (hits.length !== 1) throw new Skip(title + '没有唯一匹配项。')
      return hits[0][0]
    }
    const select = async (k, value, title) => {
      const f = p.search[k]
      if (f?.value !== value) p = await this.edit(p, f, value, title)
      if (p.search[k]?.value !== value) throw new Skip(title + '未能按计划填入。')
    }
    const termField = p.search.term
    if (termField && termField.value !== this.term)
      await select(
        'term',
        choose(termField, (v, t) => v === this.term || P.term(t) === this.term, '学期'),
        '学期',
      )
    const subValue = p.search.subject?.options
      ? choose(
          p.search.subject,
          (v, t) => v === subject || t === subject || t.startsWith(subject + ' - '),
          '学科 ' + subject,
        )
      : subject
    await select('subject', subValue, '课程学科')
    let careerValue
    if (p.search.career) {
      careerValue = choose(
        p.search.career,
        (v, t) =>
          v === this.boundCareer || P.career(v) === this.boundCareer || P.career(t) === this.boundCareer,
        '课程层次 ' + this.boundCareer,
      )
      await select('career', careerValue, '课程层次')
    }
    let op
    if (p.search.op) {
      op = choose(
        p.search.op,
        (v, t) => v === 'E' || /^(?:IS EXACTLY|EQUALS?|等于|完全匹配|正好是|精确匹配)$/.test(t),
        '精确搜索',
      )
      await select('op', op, '精确搜索')
    }
    await select('number', number, '课程编号')
    if (p.search.openOnly?.value) await select('openOnly', false, '显示全部班级')
    if (
      p.search.subject?.value !== subValue ||
      p.search.number?.value !== number ||
      (careerValue && p.search.career?.value !== careerValue) ||
      (op && p.search.op?.value !== op)
    )
      throw new Skip('搜课条件发生了变化。')
    p = await this.act(p, p.controls.search)
    if (p.type === 'largeSearch') p = await this.act(p, p.controls.continueSearch)
    p = await this.full(p)
    if (p.type !== 'results') throw new Skip(p.message || 'SIS 未返回可用班次。')
    return p
  }
  // Re-read the catalogue for an existing class. The cart only proves its
  // identity. A disabled Select button is expected for some existing rows.
  async checkExistingTeacher(p, row, item) {
    const issue = '购物车已有主班，未能复核指定老师。请在 SIS 核对，原班次已保留。'
    if (!p.controls.find) return { p, confirmed: false, issue }
    this.stage('正在核对购物车中 ' + parts(row) + ' 的授课老师')
    let confirmed = false,
      listing
    try {
      listing = await this.queryClasses(p, item)
      const { target } = this.matchListing(listing, { ...item, section: row.section, nbr: row.nbr }, true)
      confirmed = exact(row, target) && linkedInfo(row, target).confirmed
    } catch (e) {
      if (!(e instanceof Skip)) throw e
    }
    // Prefer the verified return action, preserving the existing school page.
    const fresh = listing?.controls?.returnCart
      ? this.cartReady(await this.full(await this.returnFromSearch(listing)))
      : await this.openCart()
    const same = fresh.cart.filter((x) => exact(row, x))
    if (
      fresh.cart.length !== p.cart.length ||
      p.cart.some((x) => !fresh.cart.some((y) => exact(x, y))) ||
      same.length !== 1
    )
      throw new Halt('核对老师时购物车已变化，请查看 SIS。')
    if (!linkedInfo(same[0], item).confirmed || (item.wait && !same[0].wait)) confirmed = false
    return { p: fresh, confirmed, issue: confirmed ? '' : issue }
  }
  matchListing(p, o, existing = false) {
    if (p.type !== 'results' || p.partial || !this.termBound || !this.term)
      throw new Skip('没有完整的当期搜索结果。')
    this.checkTerm(p)
    const desired = requestedClass(o)
    const shown = p.results.filter((x) => x.code === o.code && x.nbr && x.section && isPrimary(x))
    const exactRows = shown.filter((x) => exact(desired, x))
    const candidates = exactRows.filter((x) => T.teaches(x, o.teacher))
    if (o.teacher && exactRows.length && !candidates.length)
      throw new Skip('讲课老师已变更或 SIS 尚未公布，未选择其他老师。')
    if (o.teacher && candidates.length > 1) throw new Skip('这位老师有多个讲课班，请先排课或指定班次。')
    if (candidates.length !== 1)
      throw new Skip(
        candidates.length
          ? '有多个讲课班，请指定班次。' + shown.map(parts).join('、').slice(0, 140)
          : '找不到完全匹配的班次。' +
            (shown.length ? '当前有 ' + shown.map(parts).join('、').slice(0, 150) : ''),
      )
    if (!o.section && !o.nbr && p.results.some((x) => !x.code || !x.section || !x.nbr))
      throw new Skip('页面含有未识别的候选班次，请指定讲课班。')
    const match = candidates[0]
    if (p.results.some((x) => x !== match && x.nbr === match.nbr))
      throw new Skip('同一班号出现在多行搜索结果里，已暂停。')
    if (correction(o, match) && P.term(p.term) !== this.term && this.pickedTerm !== this.term)
      throw new Skip('无法确认搜索结果所属学期，未更换班号。')
    const target = { ...o, code: match.code, nbr: match.nbr, section: match.section }
    for (const k of ['tut', 'lab']) {
      if (!o[k]) continue
      const found = p.results.filter(
        (x) => x.code === o.code && (x.section === o[k] || x.nbr === o[k]) && !isPrimary(x),
      )
      if (found.length > 1) throw new Skip(names[k] + ' ' + o[k] + ' 对应多个班号，未自动选择。')
      const assigned = o[T.teacherKey(k)]
      if (assigned && (found.length !== 1 || kind(found[0]) !== k || !T.teaches(found[0], assigned)))
        throw new Skip(names[k] + '老师已变更或无法核对，未选择其他老师。')
      if (found.length === 1) {
        target[k + 'Nbr'] = found[0].nbr
        target[k + 'Section'] = found[0].section
        if (!existing && !o.wait && /closed|full|关闭|已满|wait.?list|候补|等候/i.test(found[0].status))
          throw new Skip(names[k] + ' ' + o[k] + ' 已满或仅开放候补。')
      }
    }
    if (existing) return { match, target }
    if (!match.key) throw new Skip('目标班次不可选。' + (match.status || ''))
    if (/closed|full|关闭|已满|wait.?list|候补|等候/i.test(match.status) && !o.wait)
      throw new Skip('目标班次已满或仅开放候补，已跳过。')
    return { match, target }
  }
  async search(p, o, index) {
    p = await this.queryClasses(p, o)
    const { match, target } = this.matchListing(p, o)
    if (index != null)
      this.set(index, 'working', correction(o, target) + '已从当期 SIS 搜索结果核对主班', target)
    this.stage('已找到 ' + parts(match) + '，正在核对关联班')
    const q = await this.act(p, match.key)
    return { p: q, target, bySearch: true }
  }
  async catalog(p, items) {
    for (let i = 0; i < items.length; i++) {
      const o = items[i]
      if (!o.code) {
        this.set(i, 'skipped', '只查班号时请提供课程代码。')
        continue
      }
      this.stage('正在核对当期班号 · ' + o.code + ' · ' + (i + 1) + ' / ' + items.length)
      this.set(i, 'working', '正在查询当期课程目录')
      try {
        if (!p || (p.type === 'results' && !p.controls.modify)) p = await this.openCart()
        p = await this.queryClasses(p, o)
        const { target } = this.matchListing(p, o)
        const missed = ['tut', 'lab'].filter((k) => o[k] && !target[k + 'Nbr'])
        const linked = ['tut', 'lab']
          .filter((k) => o[k] && target[k + 'Nbr'])
          .map((k) => names[k] + ' ' + target[k + 'Section'] + ' (' + target[k + 'Nbr'] + ')')
          .join('，')
        this.set(
          i,
          missed.length ? 'review' : 'resolved',
          correction(o, target) +
            (missed.length
              ? '未在目录中核实' + missed.map((k) => names[k]).join('、')
              : linked || '当期主班已核对'),
          target,
        )
      } catch (e) {
        if (!(e instanceof Skip)) {
          this.set(i, 'review', e.message)
          throw e
        }
        this.set(i, 'skipped', e.message)
        p = null
      }
    }
    const n = this.states.filter((x) => x.status === 'resolved').length
    const fixed = this.states.filter((x) => x.resolved && correction(x.item, x.actual)).length
    return {
      ok: n === items.length,
      kind: 'catalog',
      term: this.term,
      states: this.states,
      message:
        '已核对 ' +
        n +
        ' / ' +
        items.length +
        ' 门，更新 ' +
        fixed +
        ' 个主班号。未改动购物车，可保存核对后的课表。',
    }
  }
  verifyIdentity(p, t, searchProof, allowMissing = false) {
    if (p.codes.length && ((t.code && !p.codes.includes(t.code)) || p.codes.length > 1))
      throw new Skip(
        '计划是 ' + parts(t) + '，SIS 详情页显示 ' + p.codes.join('、').slice(0, 110) + '，未确认。',
      )
    if (t.code && !p.codes.length) throw new Skip('未读到 ' + t.code + ' 的课程标题，未确认。')
    const id = p.identities.find((x) => x.nbr === t.nbr)
    if (p.type === 'options' && p.identities.some((x) => isPrimary(x) && x.nbr !== t.nbr))
      throw new Skip('详情页的讲课班数字班号不一致，未确认。')
    if (id && !exact(t, id)) throw new Skip('数字班号对应的是 ' + parts(id) + '，未确认。')
    const code = id?.code || p.codes[0] || ''
    const sec = id?.section || p.sections.find((x) => isPrimary({ section: x })) || ''
    if (t.code && code && t.code !== code) throw new Skip('详情页课程代码与计划不符。')
    if (t.section && sec && sec !== t.section)
      throw new Skip('计划讲课班为 ' + t.section + '，详情页显示 ' + sec + '，未确认。')
    const directNumber = !!id || p.numbers.includes(t.nbr)
    if (p.numbers.length && !directNumber && p.type === 'options')
      throw new Skip('详情页数字班号与计划不一致。')
    if (!allowMissing) {
      if (!searchProof && !directNumber && !(t.code && t.section && t.code === code && t.section === sec))
        throw new Skip('无法确认数字班号对应的课程，请补充课程代码和讲课班。')
      if (t.code && !code && !searchProof) throw new Skip('详情页未显示计划课程代码。')
      if (t.section && !p.sections.includes(t.section) && id?.section !== t.section && !directNumber)
        throw new Skip('详情页未能核对讲课班。')
      if (!t.code && !code) throw new Skip('未读到所填班号对应的课程。')
      if (!t.code) t.code = code
      if (!t.section && sec) t.section = sec
    }
  }
  async related(p, target, resolved) {
    p = await this.full(p)
    if (!p.related.length) throw new Skip('没有找到可用的关联班。')
    let selected = new Set()
    for (let i = 0; i < p.related.length; i++) {
      let group = p.related[i],
        k = groupKind(group)
      if (!k) {
        const byNumber = Object.keys(names).filter(
          (k) => target[k] && group.rows.some((r) => r.nbr === target[k] || r.section === target[k]),
        )
        if (byNumber.length === 1) k = byNumber[0]
      }
      const preferred = k ? target[k] : ''
      if (!preferred && group.optional && !group.rows.some((x) => x.toggle?.value)) continue
      if (!k || selected.has(k)) throw new Skip('无法区分关联班类型，未使用默认选项。')
      const list = group.rows.filter((x) => x.toggle?.key && (x.nbr || x.section))
      const hits = preferred ? list.filter((x) => x.nbr === preferred || x.section === preferred) : list
      if (hits.length !== 1 || (!preferred && group.rows.length !== 1))
        throw new Skip(
          names[k] +
            (preferred ? '与 ' + preferred + ' 没有唯一匹配。' : '有多个选项。') +
            '可选 ' +
            list
              .map((x) => x.section || x.nbr)
              .join('、')
              .slice(0, 120),
        )
      const r = hits[0]
      if (
        (target[k + 'Nbr'] && target[k + 'Nbr'] !== r.nbr) ||
        (target[k + 'Section'] && target[k + 'Section'] !== r.section)
      )
        throw new Skip(names[k] + '的班号或班次和课程目录不一致。')
      if (!target.wait && /closed|full|关闭|已满|wait.?list|候补|等候/i.test(r.status || ''))
        throw new Skip(names[k] + '已满，未加入候补。')
      if (!preferred && group.optional) throw new Skip('可选关联班已被预选，请明确指定班次。')
      if (!r.toggle.value) p = await this.edit(p, r.toggle, true, names[k])
      const chosen = p.related[i]?.rows.filter((x) => x.toggle?.value) || []
      if (chosen.length !== 1 || r.nbr !== chosen[0].nbr || r.section !== chosen[0].section)
        throw new Skip('SIS 的关联班发生变化，请核对。')
      resolved[k] = r.section || r.nbr
      resolved[k + 'Nbr'] = r.nbr
      selected.add(k)
    }
    if (!p.controls.next) throw new Skip('关联班页面缺少下一步。')
    return this.act(p, p.controls.next)
  }
  async add(p, o, i) {
    this.cartReady(p)
    this.set(i, 'working', '正在核对购物车')
    const before = p.cart.map((c) => c.nbr)
    const old = this.matchCart(p, o)
    if (old) {
      let inspected = await this.inspectExisting(p, old, o)
      if (inspected.confirmed && T.hasTeacher(o))
        inspected = await this.checkExistingTeacher(inspected.p, old.row, o)
      this.states[i].inCart = true
      this.set(
        i,
        inspected.confirmed ? 'existing' : 'review',
        correction(o, old.row) +
          (inspected.confirmed
            ? '已在购物车，跳过重复添加'
            : inspected.issue || '已有主班，请在 SIS 核对关联班和候补设置。'),
        old.row,
      )
      return inspected.p
    }
    let target = { ...o },
      searched = false
    if (o.code) {
      this.stage('正在从当期 SIS 核对 ' + [o.code, o.section].filter(Boolean).join(' '))
      const picked = await this.search(p, o, i)
      p = picked.p
      target = picked.target
      searched = true
    } else if (o.nbr && p.entry?.key && p.controls.enter) {
      this.stage('正在填入 Class Nbr ' + o.nbr)
      p = await this.edit(p, p.entry, o.nbr, '数字班号')
      if (p.entry?.value !== o.nbr) throw new Skip('数字班号输入后发生变化。')
      p = await this.act(p, p.controls.enter)
    } else throw new Skip('没有数字班号输入框，请补充课程代码和讲课班。')
    const resolved = {}
    let reachedOptions = false
    for (let step = 0; step < 5; step++) {
      if (p.type === 'cart') break
      if (p.type === 'related') {
        this.verifyIdentity(p, target, searched, true)
        this.stage('正在匹配 ' + parts(target) + ' 的关联班')
        p = await this.related(p, target, resolved)
        continue
      }
      if (p.type !== 'options' || !p.controls.next || reachedOptions)
        throw new Halt('未识别到购物车确认步骤，已停止。')
      this.verifyIdentity(p, target, searched)
      for (const k of ['tut', 'lab']) {
        if (target[k] && !resolved[k]) {
          if (!p.sections.includes(target[k]) && !p.numbers.includes(target[k]))
            throw new Skip('信息页未找到指定的' + names[k] + ' ' + target[k])
          resolved[k] = target[k]
        }
      }
      if (p.required) throw new Skip('此课还需要在 SIS 填写额外选项。')
      if (target.wait && !p.wait) throw new Skip('此班次没有候补选项，未改变计划。')
      if (p.wait && p.wait.value !== target.wait) p = await this.edit(p, p.wait, target.wait, '候补选项')
      if ((p.wait && p.wait.value !== target.wait) || (target.wait && !p.wait))
        throw new Skip('候补状态不符。')
      this.verifyIdentity(p, target, searched)
      if (before.includes(target.nbr)) throw new Skip('同一数字班号已经在购物车。')
      this.set(i, 'working', '已核对班次，正在加入', target)
      this.stage('正在加入 ' + parts(target))
      reachedOptions = true
      p = await this.act(p, p.controls.next, undefined, { commit: true })
      // This page can be the search form again. Always reconcile with the cart below.
      break
    }
    if (this.mayCommit && ['search', 'results'].includes(p.type)) p = await this.returnFromSearch(p)
    if (p.type !== 'cart') throw new Halt('未返回购物车，请在 SIS 检查结果。')
    p = await this.full(p)
    this.cartReady(p)
    const found = p.cart.filter((x) => exact(target, x))
    if (found.length !== 1) {
      if (!found.length && p.message && !p.cart.some((x) => !before.includes(x.nbr))) {
        this.mayCommit = false
        throw new Skip('SIS 未加入该课。' + p.message)
      }
      throw new Halt('购物车未返回唯一的目标班次。请核对 SIS，避免重复添加。')
    }
    if (
      !before.every((n) => p.cart.some((x) => x.nbr === n)) ||
      p.cart.some(
        (x) =>
          !before.includes(x.nbr) &&
          x.nbr !== target.nbr &&
          ![resolved.tutNbr, resolved.labNbr].includes(x.nbr),
      )
    )
      throw new Halt('购物车同时出现了其他更改，已停止。')
    this.mayCommit = false
    const confirmedRow = found[0]
    const link = linkedInfo(confirmedRow, { ...target, ...resolved })
    const actual = { ...target, ...confirmedRow, ...resolved, ...link.actual }
    this.states[i].inCart = true
    const missing =
      (target.tut && !resolved.tut) ||
      (target.lab && !resolved.lab) ||
      (target.wait && !reachedOptions) ||
      (!!confirmedRow.linkedClasses?.length && !link.confirmed)
    this.set(
      i,
      missing ? 'review' : 'added',
      correction(o, actual) + (missing ? '主班已在购物车，请核对关联班及候补' : '已从 SIS 购物车回读确认'),
      actual,
    )
    return p
  }
  checked(p, targets) {
    this.cartReady(p)
    if (
      p.extra ||
      p.cart.filter((c) => c.toggle?.value).length !== targets.length ||
      targets.some((t) => !p.cart.some((c) => c.toggle?.value && exact(t, c)))
    )
      throw new Halt('已勾选的班次与本次计划不同，未提交。')
  }
  async selectRows(p, targets) {
    this.cartReady(p)
    for (let i = 0; i <= p.cart.length + 2; i++) {
      const c = p.cart.find((c) => !!c.toggle?.value !== targets.some((t) => exact(t, c)))
      if (!c) break
      const expected = !c.toggle?.value
      if (!c.toggle?.key) throw new Halt('无法确认购物车第 ' + (p.cart.indexOf(c) + 1) + ' 行的选择框。')
      p = await this.edit(p, c.toggle, expected, '购物车选择框')
      this.cartReady(p)
      if (!p.cart.some((x) => x.nbr === c.nbr && x.toggle?.value === expected))
        throw new Halt('购物车勾选结果与计划不符。')
    }
    this.checked(p, targets)
    return p
  }
  async validate(p) {
    const rows = this.states.filter((x) => ['existing', 'added'].includes(x.status))
    const targets = rows.map((x) => x.actual)
    if (!targets.length) return p
    this.stage('正在勾选本次课表中的 ' + targets.length + ' 门课')
    p = await this.selectRows(p, targets)
    if (!p.controls.validate) throw new Halt('课程已在购物车，SIS 当前没有显示「验证」。')
    this.stage('正在核查选课条件和时间冲突')
    const before = p
    p = await this.act(p, p.controls.validate, undefined, {
      reason: '已点击验证，但未读到新的 SIS 结果。请在学校窗口查看。',
    })
    if (!['report', 'cart'].includes(p.type)) throw new Halt('已点击验证，请在 SIS 核对返回结果。')
    if (p.type === 'cart') this.cartReady(p)
    // This specific report contains only codes, no class identifiers. Bind it
    // only to the immediately preceding, checked set of cart rows. Never use
    // this as proof of enrollment or to interpret a registration confirmation.
    let resultsByCode = null
    if (p.type === 'report' && Array.isArray(p.validation)) {
      resultsByCode = new Map(p.validation.map((v) => [v.code, v]))
      const complete =
        !p.incomplete &&
        p.validation.length === targets.length &&
        resultsByCode.size === targets.length &&
        new Set(targets.map((t) => t.code)).size === targets.length &&
        targets.every(
          (t) =>
            t.code &&
            resultsByCode.has(t.code) &&
            before.cart.filter((x) => x.code === t.code).length === 1 &&
            before.cart.some((x) => x.toggle?.value && exact(t, x)),
        )
      if (!complete) {
        for (const r of rows)
          this.set(
            this.states.indexOf(r),
            'review',
            'SIS 报告与本次勾选的课程无法一一对应，请在学校窗口查看。',
          )
        return p
      }
    }
    for (const r of rows) {
      const i = this.states.indexOf(r)
      const entry = resultsByCode
        ? resultsByCode.get(r.actual.code)
        : (p.type === 'cart' ? p.cart : p.identities).find((x) => exact(r.actual, x))
      const result = entry?.state || statusOf(entry?.status || '')
      const detail = entry?.message || entry?.status || ''
      const prev = before.cart.find((x) => exact(r.actual, x))
      if (
        result === 'ok' &&
        p.type === 'cart' &&
        prev?.state === 'ok' &&
        entry.message === prev.message &&
        before.renderId === p.renderId
      ) {
        this.set(i, 'review', '保留了此前的验证标记，请在 SIS 确认是否为本次结果。')
        continue
      }
      if (result === 'ok') this.set(i, 'valid', 'SIS 验证通过' + (resultsByCode ? ' · ' + detail : ''))
      else if (result === 'bad')
        this.set(
          i,
          'invalid',
          (/Enrollment Requisites are not met/i.test(detail) ? '未满足选课条件。' : '未通过。') +
            (detail || '请打开 SIS 查看原因。'),
        )
      else this.set(i, 'review', '已请求验证，需在 SIS 查看结果。' + detail.slice(0, 90))
    }
    return p
  }
  async execute(items, config = {}) {
    if (this.started) throw new Halt('本次任务已结束或正在执行。')
    this.started = true
    this.guard()
    const err = P.check(items)
    this.checkTeachers = items.some(T.hasTeacher)
    if (!items.length || err.length) throw new Halt(err.join('。') || '请先导入课表。')
    this.states = items.map((x) => ({ item: { ...x }, actual: { ...x }, status: 'pending', detail: '' }))
    this.boundCareer = P.career(config.career || 'UG')
    this.term = this.requestedTerm = P.term(config.term)
    if (!['inspect', 'catalog', 'cart', 'validate'].includes(config.mode)) throw new Halt('未知购物车操作。')
    if ((config.term && !this.term) || !this.boundCareer) throw new Halt('请核对目标学期和课程层次。')
    if (['cart', 'validate'].includes(config.mode) && config.consent !== true)
      throw new Halt('本次尚未确认写入购物车。')
    let i = 0
    try {
      let p = await this.openCart(true)
      if (config.mode === 'inspect') {
        const canEnter = !!(p.entry?.key && p.controls.enter),
          canSearch = !!p.controls.find
        const already = items.filter(
          (o) => (o.nbr || o.section) && p.cart.some((c) => exact(requestedClass(o), c)),
        ).length
        const ready = items.every(
          (o) =>
            p.cart.some((c) => (o.nbr || o.section) && exact(requestedClass(o), c)) ||
            (o.code ? canSearch : o.nbr && canEnter),
        )
        const entry = canEnter ? '可输入班号' : canSearch ? '可按课程代码搜索' : '未找到加车入口'
        const state = p.cart.length
          ? '车内 ' + p.cart.length + ' 门，匹配 ' + already + ' 门主班'
          : '购物车为空'
        return {
          ok: ready,
          kind: 'inspect',
          term: this.term,
          states: this.states,
          message:
            '已连接 ' + P.termName(this.term) + '。' + state + '，' + entry + '。本次仅检查，未改动课程。',
        }
      }
      if (config.mode === 'catalog') return await this.catalog(p, items)
      for (; i < items.length; i++) {
        this.guard()
        try {
          p = await this.add(p, items[i], i)
        } catch (e) {
          if (!(e instanceof Skip) || this.mayCommit) throw e
          this.set(i, 'skipped', e.message)
          if (
            i + 1 < items.length ||
            (config.mode !== 'cart' &&
              this.states.some((x) => x.status === 'added' || x.status === 'existing'))
          )
            p = await this.openCart()
        }
      }
      if (config.mode !== 'cart') p = await this.validate(p)
      const wanted = config.mode === 'cart' ? ['added', 'existing'] : ['valid']
      const ok = this.states.every((x) => wanted.includes(x.status))
      const message = this.cartSummary(config.mode, ok)
      return { ok, kind: ok ? 'done' : 'partial', term: this.term, states: this.states, message }
    } catch (e) {
      if (i < this.states.length && this.states[i].status === 'working') this.set(i, 'review', e.message)
      const confirmed = this.states.filter((x) => x.inCart).length
      const summary = confirmed ? '已确认 ' + confirmed + ' / ' + items.length + ' 门在购物车。' : ''
      return {
        ok: false,
        kind: e.kind || 'halt',
        term: this.term,
        states: this.states,
        message: summary + (e.message || '操作已停止。'),
      }
    }
  }
  cartSummary(mode, ok) {
    const count = this.states.filter((x) => x.inCart).length
    const valid = this.states.filter((x) => x.status === 'valid').length
    const invalid = this.states.filter((x) => x.status === 'invalid').length
    const n = this.states.length
    if (!count) return '0 / ' + n + ' 门加车成功。请查看每门课下方的原因。'
    const status = '已确认 ' + count + ' / ' + n + ' 门在购物车。'
    return (
      status +
      (mode === 'cart'
        ? ''
        : '验证通过 ' + valid + ' 门' + (invalid ? '，未通过 ' + invalid + ' 门' : '') + '。') +
      (ok || valid + invalid === n ? '尚未注册。' : '请查看未通过或待核对的条目。')
    )
  }
}
