import * as P from './plan.mjs'
import { checkTerm, ensure, object } from './planner.mjs'
import { compareLateAdd, rosterSnapshot, selectedLateAdd } from './late-add.mjs'
import { CartTask } from './cart.mjs'

// One interactive read per request. Polls observe the loading browser DOM,
// not the catalogue or seats. No timers survive the foreground operation.
export function rosterTask(bridge, notify, timing = {}) {
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const wait = timing.poll ?? 310
  const timeout = timing.timeout ?? 22000
  const login = timing.login ?? 720000
  let stopped = false, used = false
  function guard() {
    ensure(!stopped, '已停止读取正式课表。')
  }
  async function request(op, args = {}) {
    guard()
    const response = await bridge(op, args)
    guard()
    ensure(!response?.error, 'SIS 列表已变化，请重新读取。')
    ensure(response?.type !== 'closed', 'SIS 窗口已关闭。')
    return response
  }
  return {
    stop() { stopped = true },
    async execute(input) {
      ensure(!used, '本次读取已结束，请重新发起核对。')
      used = true
      const term = checkTerm(input?.term)
      const career = P.career(input?.career ?? 'UG')
      ensure(career, '请选择课程层次。')
      const stage = (text) => notify('stage', { text })
      const matching = (r) => P.term(r.term) === term && P.career(r.career) === career && r.enabled
      stage('正在打开 SIS「我的课程表」')
      await request('listOpen', { current: input.current === true })
      let until = Date.now() + timeout
      let loginUntil = 0, returned = false, changed = false, settled = '', misses = 0
      let selection = false, chosen = false, requested = false, filtered = false
      while (true) {
        guard()
        const s = await request('listScan')
        if (s?.type !== 'schedule') settled = ''
        if (s?.type === 'login' || s?.type === 'challenge') {
          ensure(!input.requireSession, 'SIS 登录已过期，请重新登录并刷新正式课表。')
          if (!loginUntil) {
            returned = changed = chosen = selection = requested = false
            misses = 0
            loginUntil = Date.now() + login
            stage('请在学校窗口完成登录和校方验证，之后会继续读取课表。')
            await request('focus')
          }
          ensure(Date.now() < loginUntil, '等待学校验证超时，请重新读取。')
          await delay(wait)
          continue
        }
        if (loginUntil) {
          loginUntil = 0
          until = Date.now() + timeout
          stage('正在核对目标学期和课程层次')
        }
        ensure(Date.now() < until, '没有读到完整列表。请在 SIS 核对「我的课程表」后重新读取或粘贴。')
        if (!s || s.type === 'busy') { await delay(wait); continue }
        if (s.type === 'home') {
          if (!returned) {
            returned = true
            await request('listOpen')
          }
          await delay(wait)
          continue
        }
        if (s.type === 'listTerms') {
          if (requested) { await delay(wait); continue }
          const options = s.terms.filter(matching)
          ensure(options.length === 1, '无法找到唯一的目标学期和课程层次，请在 SIS 核对。')
          const hit = options[0]
          if (!hit.checked) {
            if (!selection) {
              selection = true
              await request('listAct', { key: 'listTerm' + s.terms.indexOf(hit), stamp: s.stamp })
            }
          } else {
            ensure(s.terms.filter((r) => r.checked).length === 1, '选中学期不唯一。')
            requested = true
            chosen = true
            await request('listAct', { key: 'listGo', stamp: s.stamp })
          }
          await delay(wait)
          continue
        }
        if (s.type === 'schedule' || s.type === 'incomplete' || s.type === 'listFilters') {
          const mismatch = (s.term && P.term(s.term) !== term) || (s.career && P.career(s.career) !== career)
          if (mismatch && s.changeStamp && !changed && !chosen) {
            changed = true
            await request('listAct', { key: 'listChange', stamp: s.changeStamp })
            await delay(wait)
            continue
          }
          if (mismatch && changed && !chosen) { await delay(wait); continue }
          ensure(!mismatch, 'SIS 正式课表和目标学期或课程层次不一致，未继续。')
          if (s.type === 'listFilters') {
            ensure(s.career || chosen, '未能核对课程层次，请在 SIS 选择目标学期。')
            if (!filtered) {
              stage('正在展开已选、候补和退选记录')
              filtered = true
              await request('listAct', { key: 'listFilters', stamp: s.stamp })
            } else ensure(++misses <= 6, '请在 SIS 展开已选、候补及退选课程，应用筛选后重读。')
            await delay(wait)
            continue
          }
          if (s.type === 'incomplete') {
            if (++misses <= 2) { await delay(wait); continue }
            throw Error(s.message || '课表未展开，请核对「我的课程表」列表。')
          }
          ensure(s.career || chosen, '没有识别到课程层次，请在 SIS 切换学期或粘贴完整课表。')
          misses = 0
          const result = rosterSnapshot({ ...s, career: s.career || career })
          ensure(result.term === term && result.career === career, '正式课表与目标学期不符。')
          const signature = JSON.stringify(result)
          if (settled !== signature) { settled = signature; await delay(wait); continue }
          return result
        }
        throw Error(({ expired: 'SIS 登录已失效，请重新登录。', blocked: '当前不是可读取的 SIS 课表页。',
          network: '无法连接 SIS，请检查网络。' })[s.type] || '未能读取 SIS 正式课表，请检查学校窗口。')
      }
    },
  }
}

// The public plugin can re-check a live schedule and validate only the
// requested missing classes. Enrollment stays in the desktop host.
export function lateAddTask(bridge, notify, timing = {}) {
  const reader = rosterTask(bridge, notify, timing)
  let cart, stopped = false
  return {
    stop() { stopped = true; reader.stop(); cart?.stop() },
    async execute(input, options = {}) {
      ensure(object(input) && object(input.plan) && object(options), '请提供预选课表。')
      const { plan, pending = [], codes = [] } = structuredClone(input)
      const mode = options.mode ?? 'inspect'
      ensure(mode === 'inspect' || mode === 'validate', '补选插件只支持读取或补加并验证。')
      ensure(mode !== 'validate' || (options.consent === true && Array.isArray(codes) && codes.length),
        '请先确认要补加的课程和本次操作。')
      const roster = await reader.execute({ term: plan.term, career: plan.career, requireSession: mode === 'validate' })
      const comparison = compareLateAdd({ plan, roster, pending })
      if (mode === 'inspect') return comparison
      ensure(!stopped, '已停止补加。')
      const items = selectedLateAdd(comparison, codes)
      const dropped = comparison.rows.filter((r) => r.status === 'dropped' && codes.includes(r.item.code))
      const readd = options.readd ?? []
      ensure(Array.isArray(readd) && readd.length === dropped.length &&
        dropped.every((r) => readd.includes(r.item.code)), '退选记录有变化，请逐门确认要恢复的课程。')
      ensure(!roster.empty || options.confirmEmpty === true, '本学期正式课表为空，请先核对。')
      // A new sign-in can mean a different student. Never resume a write
      // against a schedule read before that sign-in.
      const bound = async (op, args) => {
        ensure(!stopped, '已停止补加。')
        const response = await bridge(op, args)
        ensure(!stopped, '已停止补加。')
        if (['login', 'expired'].includes(response?.type))
          throw Error('登录状态已变化，请重新登录并读取正式课表。')
        return response
      }
      cart = new CartTask(bound, notify, timing)
      const result = await cart.execute(items, { term: comparison.term, career: comparison.career,
        mode: 'validate', consent: true })
      return { comparison, result }
    },
  }
}
