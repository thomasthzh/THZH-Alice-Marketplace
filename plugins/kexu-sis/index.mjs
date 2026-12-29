import { teachers, byTeacher } from './teachers.mjs'
import { parseSelection } from './draft.mjs'
import { id, createBoard } from './board.mjs'
import { parsePlan, compareCart, preferences, schedule, checkTerm, ensure, object } from './planner.mjs'
import { read as readCurriculum, sports as readSports } from './curriculum.mjs'
import { createRegistry, fromPages, query } from './registry.mjs'
import { planSelection, selectCourses } from './choices.mjs'
import { registerRoutes } from './routes.mjs'
import { CartTask } from './cart.mjs'
import { browserBridge, plannerTask } from './catalogue.mjs'
import { compareLateAdd, parseRoster, rosterSnapshot, selectedLateAdd } from './late-add.mjs'
import { rosterTask, lateAddTask } from './late-task.mjs'
import facts from './requirements.json' with { type: 'json' }

const version = '1.3.0'
const defaults = { major: '金融工程', year: 2026, term: '2620', filters: {} }

function settings(input) {
  const config = { ...defaults, ...input }
  const { major, year, term } = query(config)
  ensure(!/[<>\u0000-\u001f]/.test(major), '请填本科专业的名称或缩写。')
  // Earlier installations persisted nested filters. An explicit false in the
  // v1 form must also release a Friday stored as day 4. Keep all other days.
  const filters = preferences(config.filters)
  if (config.early !== undefined) filters.early = config.early
  if (config.friday !== undefined) {
    filters.days = filters.days.filter((d) => d !== 4)
    filters.friday = config.friday
  }
  return { major, year, term, filters: preferences(filters) }
}

function mount(ctx, config) {
  const online = typeof ctx.http?.route === 'function'
  // Pre-24.1 hosts exposed the raw registry but had no dynamic navigation.
  const tab = typeof ctx.ui?.registerTab === 'function' && (!ctx.ui.getManifest || !!ctx.ui.scopeForPlugin)
  let registry = createRegistry(facts)
  const board = createBoard(ctx, online, tab, () => {
    // A superseded handbook download must not block the next request.
    registry.dispose()
    registry = createRegistry(facts)
  })
  const counts = { parsed: 0, studied: 0, scheduled: 0, compared: 0 }
  let disposed = false,
    active = null
  const live = () => ensure(!disposed, '课序已停用。')
  const use = (key, fn) => (input) => {
    live()
    const ret = fn(input)
    counts[key]++
    return ret
  }
  async function study(input, options) {
    live()
    const value = await registry.study(input, options)
    live()
    counts.studied++
    return value
  }

  // The browser belongs to the calling host. Never accept a browser via JSON
  // or a token, store it in config or route arbitrary actions from the UI.
  function exclusive(task, execute) {
    return Object.freeze({
      stop: () => task.stop(),
      async execute(...args) {
        live()
        ensure(!active, '已有 SIS 操作进行中。')
        active = task
        try {
          return await execute(...args)
        } finally {
          active = null
        }
      },
    })
  }
  function createPlannerTask(bridge, notify = () => {}, timing = {}) {
    live()
    ensure(typeof bridge === 'function' && typeof notify === 'function', '请连接本机 SIS 浏览器适配器。')
    const task = plannerTask(bridge, notify, timing, (data, incomplete) => {
      live()
      return board.show(data, false, incomplete)
    })
    return exclusive(task, async (input) => {
      const result = await task.execute(structuredClone(input))
      live()
      counts.scheduled++
      return result
    })
  }
  function createCartTask(bridge, notify = () => {}, timing = {}) {
    live()
    ensure(typeof bridge === 'function' && typeof notify === 'function', '请连接本机 SIS 浏览器适配器。')
    const task = new CartTask(bridge, notify, timing)
    return exclusive(task, async (items, options = {}) => {
      ensure(object(options), '请提供购物车操作设置。')
      const mode = options.mode ?? 'inspect'
      ensure(['inspect', 'catalog', 'cart', 'validate'].includes(mode), '不支持此购物车操作。')
      const term = options.term ? checkTerm(options.term) : ''
      ensure(Array.isArray(items) && items.length > 0 && items.length <= 40, '请提供 1–40 门已选课程。')
      const plan = parsePlan({ items, term, career: options.career ?? 'UG' })
      ensure(plan.items.length === items.length && !plan.duplicates, '请先核对重复或未识别的课程。')
      ensure(
        !['cart', 'validate'].includes(mode) || Boolean(plan.term && options.consent === true),
        '加车前须确认目标学期和本次操作。',
      )
      return task.execute(plan.items, {
        term: plan.term,
        career: plan.career,
        mode,
        consent: options.consent === true,
      })
    })
  }

  const managed =
    (factory) =>
    (bridge, notify = () => {}, timing = {}) => {
      live()
      ensure(typeof bridge === 'function' && typeof notify === 'function', '请连接独立 SIS 窗口。')
      const task = factory(bridge, notify, timing)
      return exclusive(task, (...args) => task.execute(...structuredClone(args)))
    }
  const configure = (next) => {
    live()
    let checked
    try {
      checked = settings(next)
    } catch (error) {
      board.invalidConfig(error)
      throw error
    }
    board.configure(checked)
  }
  const api = Object.freeze({
    version,
    parsePlan: use('parsed', parsePlan),
    teachers,
    byTeacher,
    parseSelection: use('parsed', parseSelection),
    compareCart: use('compared', compareCart),
    schedule: use('scheduled', (input) => (input?.present === true ? board.show(input) : schedule(input))),
    study,
    currentPlan: () => {
      live()
      return board.exportPlan()
    },
    currentSelection: () => {
      live()
      return board.exportDraft()
    },
    majors: () => {
      live()
      return registry.majors()
    },
    // Native hosts can reuse the parser after extracting PDF coordinates
    // locally (e.g. when a newly published document is not indexed yet).
    readCurriculum: use('studied', readCurriculum),
    readSports: (...args) => {
      live()
      return readSports(...args)
    },
    fromPages: (...args) => {
      live()
      return fromPages(...args)
    },
    selectCourses: (...args) => {
      live()
      return selectCourses(...args)
    },
    async quick(input, options) {
      const snapshot = structuredClone(input)
      const plan = await study(snapshot, options)
      live()
      const result = planSelection(plan, snapshot, snapshot.present === true ? board.show : schedule)
      if (result.plans) counts.scheduled++
      return result
    },
    compareLateAdd: use('compared', compareLateAdd),
    parseRoster: (input) => {
      live()
      return parseRoster(input)
    },
    rosterSnapshot: (input) => {
      live()
      return rosterSnapshot(input)
    },
    selectedLateAdd: (result, codes) => {
      live()
      return selectedLateAdd(result, codes)
    },
    createRosterTask: managed(rosterTask),
    createLateAddTask: managed(lateAddTask),
    createCartTask,
    createPlannerTask,
    browserBridge(page) {
      live()
      const connection = browserBridge(page)
      return (...args) => {
        live()
        return connection(...args)
      }
    },
    metrics: () => ({ version, ...counts, busy: !!active, http: online }),
  })
  ctx.effect(() => () => {
    disposed = true
    active?.stop()
    registry.dispose()
    board.dispose()
  })
  ctx.effect(() => ctx.provide('kexuSis', api))
  if (tab)
    ctx.effect(() =>
      ctx.ui.registerTab({
        id,
        owner: id,
        label: '课序',
        shortLabel: '课序',
        title: '课序',
        subtitle: '港中深 SIS · 按修读计划选课',
        order: 94,
      }),
    )
  if (ctx.ui?.registerStatusPill)
    ctx.effect(() =>
      ctx.ui.registerStatusPill({
        id: id + '.status',
        owner: id,
        label: '课序',
        value: '排课服务已启用',
        tone: 'accent',
        order: 94,
      }),
    )
  if (ctx.ui?.registerCommand)
    ctx.effect(() =>
      ctx.ui.registerCommand({
        id: id + '.open',
        owner: id,
        title: '课序 · 快速排课',
        subtitle: '查看修读计划与排课示例',
        tab: tab ? id : 'armory',
        action: 'refresh',
      }),
    )
  if (online) registerRoutes(ctx, api, board)
  // Alice can save a configuration while the external module is stopped.
  // Keep the correction form reachable even for a bad year/term combination.
  let initial
  try {
    initial = settings(config)
  } catch (error) {
    board.invalidConfig(error)
  }
  if (initial) board.configure(initial)
  return { configure, metrics: api.metrics }
}

// Card state belongs to the current mount. Metrics expose counts and state only.
export function createPlugin() {
  let current
  return {
    name: id,
    displayName: '课序 · 港中深 SIS 排课助手',
    category: 'external',
    version,
    description:
      '按港中深本科修读计划选择方向、替代课和体育项目。把清单复制到课序工作台，再查真实班次、选老师、加车或补选。',
    inject: { required: [], optional: ['ui', 'http'] },
    provides: ['kexuSis'],
    defaultConfig: { ...defaults, filters: {} },
    getMetrics() {
      return current?.metrics() ?? { version, busy: false }
    },
    onConfigUpdate(next = {}) {
      current?.configure(next)
    },
    apply(ctx, config = {}) {
      const instance = mount(ctx, config)
      current = instance
      ctx.effect(() => () => {
        if (current === instance) current = undefined
      })
    },
  }
}

export default createPlugin()
