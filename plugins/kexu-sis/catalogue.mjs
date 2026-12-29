import * as T from './teachers.mjs'
import { CartTask } from './cart.mjs'
import { schedulePage } from './schedule-page.mjs'
import { sisPage } from './sis-page.mjs'
import { term as termOf } from './plan.mjs'
import { checkTerm, ensure, preferences, schedule } from './planner.mjs'
import { codeRe, kind, open, reason, slots } from './schedule.mjs'

const sis = 'https://sis.cuhk.edu.cn'
const list = sis + '/psp/csprd/EMPLOYEE/HRMS/c/SA_LEARNER_SERVICES.SSR_SSENRL_LIST.GBL'
const cart =
  sis + '/psp/csprd/EMPLOYEE/HRMS/c/SA_LEARNER_SERVICES_2.SSR_SSENRL_CART.GBL?Page=SSR_SSENRL_CART&Action=A'

// A dedicated Playwright Page is supplied by the caller, never obtained from
// Alice, a debugging port or a browser profile. The only browser function is
// a static, origin-checked SIS page adapter. Do not run it on authentication pages.
export function browserBridge(page) {
  ensure(
    page &&
      ['goto', 'url', 'evaluate', 'bringToFront', 'isClosed'].every((k) => typeof page[k] === 'function'),
    '请提供独立的 SIS 浏览器标签页。',
  )
  let previewing = false, onList = false
  return async (op, args = {}) => {
    if (page.isClosed()) return { type: 'closed' }
    if (op === 'focus') {
      await page.bringToFront()
      return true
    }
    const url = new URL(page.url())
    const onSis = url.origin === sis
    const signed =
      onSis &&
      /^\/ps[cp]\/csprd(?:_\d+)?\/EMPLOYEE\//i.test(url.pathname) &&
      !/^(?:login|logout|expire)$/i.test(url.searchParams.get('cmd') || '')
    const login =
      url.protocol === 'https:' &&
      (url.hostname.endsWith('.cuhk.edu.cn') ||
        ['login.microsoftonline.com', 'login.live.com'].includes(url.hostname))
    if (op === 'listOpen') {
      if (!signed && login && (!onSis || url.pathname.startsWith('/sso/') || url.searchParams.has('cmd')))
        return true
      ensure(url.href === 'about:blank' || onSis, '请提供空白标签页或 SIS 页面。')
      onList = true
      if (args.current === true && signed && /\/(?:h\/|c\/SA_LEARNER_SERVICES(?:_2)?\.SSR_SSENRL_LIST\.GBL\/?$)/i.test(url.pathname)) return true
      await page.goto(list, { waitUntil: 'domcontentloaded', timeout: 30000 })
      return true
    }
    if (op === 'listScan' || op === 'listAct') {
      if (!signed) return op === 'listAct' ? { error: 'stale' } : { type: login ? 'login' : 'blocked' }
      if (!/\/(?:h\/|c\/SA_LEARNER_SERVICES(?:_2)?\.SSR_SSENRL_LIST\.GBL\/?$)/i.test(url.pathname))
        return op === 'listAct' ? { error: 'stale' } : { type: 'home' }
      try {
        return await page.evaluate(schedulePage, { op, key: args.key, stamp: args.stamp })
      } catch {
        return op === 'listAct' ? { error: 'stale' } : { type: page.isClosed() ? 'closed' : 'busy' }
      }
    }
    if (op === 'open' || op === 'navigate') {
      if (
        op === 'open' &&
        !previewing && !onList &&
        (signed || (login && (!onSis || url.pathname.startsWith('/sso/') || url.searchParams.has('cmd'))))
      )
        return true
      ensure(url.href === 'about:blank' || onSis, '请提供空白标签页或 SIS 页面。')
      previewing = false
      onList = false
      await page.goto(cart, { waitUntil: 'domcontentloaded', timeout: 30000 })
      return true
    }
    ensure(op === 'scan' || op === 'act', '未知 SIS 操作。')
    if (!signed) return op === 'act' ? { error: 'stale' } : { type: login ? 'login' : 'blocked' }
    const { key, value, stamp, planning } = args
    if (op === 'act' && planning === true && /^pick\d+$/.test(key)) previewing = true
    try {
      return await page.evaluate(sisPage, {
        op,
        key,
        value,
        stamp,
        planning: planning === true,
        checkTeachers: args.checkTeachers === true,
      })
    } catch {
      // Navigation can race a read. Never replay a click after a page change.
      if (op === 'scan') return { type: page.isClosed() ? 'closed' : 'busy' }
      return { error: 'stale' }
    }
  }
}

const searchActions =
  /^(?:go|changeTerm|returnCart|all|term\d{1,2}|findBy|classSearch|find|subject|op|career|searchTerm|catalog|openOnly|search|modify|continueSearch|pick\d{1,3})$/
function association(rows, detail, main) {
  const blocked = { blocked: 'SIS 未确认关联班' }
  if (detail.type !== 'related' || detail.partial || !detail.related?.length) return blocked
  if (
    detail.codes?.length !== 1 ||
    detail.codes[0] !== main.code ||
    (!detail.sections?.includes(main.section) && !detail.numbers?.includes(main.nbr))
  )
    return blocked
  const result = { tut: [], lab: [] }
  for (const group of detail.related) {
    if (group.optional || !group.rows.length) return blocked
    const mapped = group.rows.map((candidate) =>
      rows.find(
        (r) =>
          (!candidate.code || r.code === candidate.code) &&
          r.section === candidate.section &&
          r.nbr === candidate.nbr,
      ),
    )
    if (mapped.some((r) => !r)) return blocked
    const type = kind(mapped[0])
    if (type === 'main' || result[type].length || mapped.some((r) => kind(r) !== type)) return blocked
    result[type] = mapped
      .filter((r, i) => {
        const entry = group.rows[i]
        return entry.toggle?.key && open(r) && (!entry.status || open(entry))
      })
      .map((r) => r.nbr)
    if (!result[type].length) return blocked
  }
  return result
}

export function plannerTask(bridge, notify, timing, present) {
  const run = new CartTask(
    async (op, args = {}) => {
      if (op === 'act') ensure(searchActions.test(args.key), '排课时只能查看目录与关联班。')
      return bridge(op, { ...args, planning: true })
    },
    notify,
    timing,
  )
  return {
    stop: () => run.stop(),
    async execute(input) {
      ensure(!run.started, '请重新创建排课任务。')
      run.started = true
      run.guard()
      const term = checkTerm(input.term),
        codes = input.codes
      const filters = preferences(input.filters)
      ensure(
        Array.isArray(codes) &&
          codes.length &&
          codes.length <= 30 &&
          codes.every((c) => typeof c === 'string' && codeRe.test(c)) &&
          new Set(codes).size === codes.length,
        '请指定 1–30 门不同的课程。',
      )
      run.boundCareer = 'UG'
      run.requestedTerm = run.term = term
      run.states = Array(40).fill(null)
      let page = await run.openCart(true),
        probes = 0,
        incomplete = false
      const records = []
      async function lookup(code) {
        if (!page || (page.type === 'results' && !page.controls.modify)) page = await run.openCart()
        page = await run.queryClasses(page, { code })
        run.checkTerm(page)
        ensure(
          run.termBound &&
            (termOf(page.term) || run.pickedTerm) === term &&
            !page.partial &&
            page.results.length <= 500 &&
            page.results.every((r) => r.code === code && r.nbr && r.section),
          code + ' 的目标学期或班次不完整。',
        )
        return page.results.map(({ nbr, section, kind: component, status, key, meetings }) => ({
          code,
          nbr,
          section,
          kind: component,
          status,
          selectable: !!key || kind({ section, kind: component }) !== 'main',
          meetings: (meetings || []).map(({ time, period, teacher }) => ({ time, period, teacher })),
        }))
      }
      for (const code of codes) {
        run.stage('查询 ' + code + ' · ' + (records.length + 1) + ' / ' + codes.length)
        const rows = await lookup(code)
        const record = { term, code, rows, links: {} }
        records.push(record)
        if (!rows.some((r) => kind(r) !== 'main')) continue
        const pin = input.locks?.[code]?.main
        const teacher = input.locks?.[code]?.teacher
        for (const main of rows.filter(
          (r) => kind(r) === 'main' && open(r) && (!pin || pin === r.section) && T.teaches(r, teacher),
        )) {
          const times = slots(main)
          if (!times.length || times.some((t) => reason(t, filters))) continue
          if (probes >= 24) {
            incomplete = true
            break
          }
          if (!page) {
            const fresh = await lookup(code)
            ensure(JSON.stringify(fresh) === JSON.stringify(rows), code + ' 的开课目录已变化，请重新读取。')
          }
          const hit = page.results.filter(
            (r) => r.code === code && r.section === main.section && r.nbr === main.nbr,
          )
          ensure(hit.length === 1 && hit[0].key, '无法确认讲课班。')
          run.stage('核对 ' + code + ' ' + main.section + ' 的关联班')
          probes++
          const detail = await run.full(await run.act(page, hit[0].key))
          run.verifyIdentity(detail, main, true, true)
          record.links[main.nbr] = association(rows, detail, main)
          page = null
        }
      }
      run.guard()
      const solve = input.present === true && present ? present : schedule
      return { ...solve({ ...input, term, records, filters }, incomplete), records, incomplete }
    },
  }
}
