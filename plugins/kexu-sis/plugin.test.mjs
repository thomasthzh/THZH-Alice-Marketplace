// Offline tests. No live SIS account, browser, school downloads or Alice install.
import { test } from 'node:test'
import { CartTask } from './cart.mjs'
import assert from 'node:assert/strict'
import { createPlugin } from './index.mjs'
import { createBoard, example, prefix } from './board.mjs'
import manifest from './alice-plugin.json' with { type: 'json' }
import { createDraft, parseSelection } from './draft.mjs'
import { createRegistry, handbook, published, query } from './registry.mjs'
import { selectCourses, planSelection } from './choices.mjs'
import { parsePlan, schedule, compareCart, preferences } from './planner.mjs'
import { parse } from './plan.mjs'
import { slots, clash } from './schedule.mjs'

const term = '2620'
const records = () => example(term)
const sample = { code: 'AAA1001', section: 'L01', nbr: '9001' }
const course = (code, nbr, time, period = '') => ({
  code,
  term,
  rows: [{ code, nbr, section: 'L01', status: 'Open', meetings: [{ time, period }] }],
})
const testInput = { term, year: 2026, major: '测试专业' }
const selectedStudy = {
  ...testInput,
  sources: [],
  warnings: [],
  sports: Array.from({ length: 6 }, (_, i) => ({
    key: String(i),
    name: '项目' + i,
    codes: i === 4 ? ['TST1205F', 'TST1205M'] : ['TST120' + (i + 1)],
  })),
  streams: [
    {
      name: '测试方向',
      page: 1,
      required: ['AAA1001'],
      alternatives: [['BBB1002', 'BBB1003']],
      pools: [
        { take: 1, max: 2, options: ['CCC3001', 'CCC3002', 'CCC3003'], exclusive: [['CCC3001', 'CCC3002']] },
      ],
    },
  ],
}

function host(withUi = false, config = {}) {
  const effects = [],
    routes = new Map(),
    cards = new Map(),
    tabs = new Map(),
    commands = new Map()
  const ctx = {
    effect(fn) {
      effects.push(fn())
    },
    provide(key, api) {
      ctx[key] = api
      return () => {
        delete ctx[key]
      }
    },
  }
  if (withUi) {
    ctx.http = {
      route(method, path, handler, meta) {
        assert.equal(meta.auth, 'admin')
        assert.equal(meta.owner, 'kexu-sis')
        assert(path.startsWith(prefix + '/'))
        const key = method + ' ' + path
        assert(!routes.has(key))
        routes.set(key, handler)
        return () => routes.delete(key)
      },
    }
    ctx.ui = {
      registerTab(tab) {
        tabs.set(tab.id, tab)
        return () => tabs.delete(tab.id)
      },
      registerCommand(command) {
        commands.set(command.id, command)
        return () => commands.delete(command.id)
      },
      registerCard(c) {
        assert.ok(c.actions.length <= 4 && c.fields.length <= 16)
        cards.set(c.id, c)
        return () => {
          if (cards.get(c.id) === c) cards.delete(c.id)
        }
      },
    }
  }
  const plugin = createPlugin()
  plugin.apply(ctx, config)
  const run = async (name, body = {}, method = 'POST') => {
    const handler = routes.get(method + ' ' + prefix + '/' + name)
    assert(handler)
    return JSON.parse(await handler({ body }))
  }
  return {
    api: ctx.kexuSis,
    plugin,
    ctx,
    cards,
    tabs,
    commands,
    routes,
    run,
    stop() {
      while (effects.length) effects.pop()?.()
    },
  }
}

test('import text, structured rows and linked tutorials without guessing the target term', () => {
  const plan = parsePlan('学期 2620\nAAA1001 L01 T01\nAAA1001 L01 T01')
  assert.equal(plan.term, term)
  assert.equal(plan.items.length, 1)
  assert.equal(plan.duplicates, 1)
  assert.equal(plan.items[0].tut, 'T01')
  assert.equal(parsePlan({ items: [sample, { code: sample.code, section: 'T02' }] }).items[0].tut, 'T02')
  assert.equal(parsePlan({ text: '课程代码,讲课班,班号\nAAA1001,L01,9001' }).items[0].nbr, '9001')
  assert.throws(() => parsePlan({ term: '2610', text: '学期 2620\nAAA1001 L01' }))
  assert.throws(() => parsePlan({ items: [sample], text: 'AAA1001 L01' }))
  assert.throws(() => parsePlan({ items: [sample, { ...sample, code: 'BBB1002' }] }))
})

test('cart comparison flags another section, missing components, and ambiguous snapshots', () => {
  const plan = { term, items: [sample] }
  const compare = (cart) => compareCart({ term, plan, cart })
  assert.equal(compare([]).pending.length, 1)
  assert.equal(compare([sample]).existing.length, 1)
  assert.equal(compare([{ ...sample, section: 'L02' }]).review.length, 1)
  assert.equal(compare([sample, sample]).review.length, 1)
  assert.equal(
    compareCart({ term, plan: { term, items: [{ ...sample, tut: 'T01' }] }, cart: [sample] }).review.length,
    1,
  )
  assert.throws(() => compareCart({ term: '2610', plan, cart: [] }))
})

test('avoid early classes and Friday, respect pins, keep linked classes, omit private data', () => {
  const input = {
    term,
    records: records(),
    filters: { early: true, friday: true },
    locks: { AAA1001: { main: 'L02' } },
  }
  input.records[0].rows[1].meetings[0].teacher = 'PRIVATE_SENTINEL'
  const { plans } = schedule(input)
  assert.ok(plans.length > 0 && plans.length <= 6)
  for (const p of plans) {
    assert(p.times.every((t) => t.start >= 600 && t.day !== 4))
    assert.equal(p.items[0].section, 'L02')
    assert.equal(p.items[0].tut, 'T01')
    assert(!JSON.stringify(p).includes('PRIVATE_SENTINEL'))
    assert.deepEqual(parsePlan(p).items, p.items)
  }
  input.locks.AAA1001.main = 'L01'
  assert.equal(schedule(input).plans.length, 0)
  delete input.records[0].links
  assert.equal(schedule({ ...input, locks: {} }).plans.length, 0)
})

test('no invented classes for incomplete catalogues, overlaps, unknown times, or closed sections', () => {
  const a = course('AAA1001', '123', '周一 10:00-11:00')
  const b = course('BBB1002', '456', 'Mon 10:30 am - 11:50 am')
  assert.equal(schedule({ term, records: [a, b] }).plans.length, 0)
  assert.equal(
    schedule({ term, records: [a], filters: { blocks: [{ day: -1, start: 650, end: 690 }] } }).plans.length,
    0,
  )
  assert.throws(() => schedule({ term, records: [a, { ...b, partial: true }] }))
  assert.throws(() => schedule({ term, records: [a, { ...b, term: '2610' }] }))
  assert.throws(() => schedule({ term, records: [a, a] }))
  assert.throws(() => schedule({ term, records: [a], filters: { friday: 'false' } }))
  b.rows[0].status = 'Closed'
  assert.equal(schedule({ term, records: [b] }).plans.length, 0)
  a.rows[0].meetings[0].time = 'TBA'
  assert.equal(schedule({ term, records: [a] }).plans.length, 0)
})

test('date ranges distinguish consecutive modules and reject invalid dates', () => {
  const get = (period) => slots({ meetings: [{ time: 'MoWe 10:00-11:50', period }] })
  const p = get('2027-01-01 - 2027-02-01')
  assert.equal(p.length, 2)
  assert(!clash(p, get('2027-02-02 - 2027-03-01')))
  assert(clash(p, get('2027-02-01 - 2027-03-01')))
  assert.equal(get('2027-02-30 - 2027-03-01').length, 0)
})

test('choose alternatives, one PE section and explicit electives before scheduling', () => {
  const selection = { alternatives: ['BBB1002'], electives: [['CCC3001']], sport: 'TST1205F' }
  const result = selectCourses(selectedStudy, selection)
  assert.deepEqual(result.codes, ['AAA1001', 'BBB1002', 'CCC3001', 'TST1205F'])
  for (const part of [
    { sport: undefined },
    { electives: [['CCC3001', 'CCC3002']] },
    { alternatives: ['CCC3002'] },
    { extra: ['TST1205M'] },
  ]) {
    assert.throws(() => selectCourses(selectedStudy, { ...selection, ...part }))
  }
  const rows = result.codes.map((code, i) =>
    course(code, String(9000 + i), ['Mo', 'Tu', 'We', 'Th'][i] + ' 10:00-11:00'),
  )
  assert.equal(planSelection(selectedStudy, { selection, records: rows }).plans.length, 1)
  assert.throws(() => planSelection(selectedStudy, { selection, records: rows.slice(1) }))
})

test('native study card keeps selections across option pages, never preselects a PE variant', () => {
  const draft = createDraft(selectedStudy, preferences())
  draft.act('nextPage')
  draft.act('pick0')
  draft.act('nextItem')
  draft.act('pick0')
  draft.act('nextItem')
  draft.act('pick2')
  assert.throws(() => draft.exportDraft(), /体育/)
  draft.act('prevItem')
  draft.act('prevItem')
  draft.act('pick1')
  draft.act('early')
  draft.act('friday')
  const current = draft.exportDraft()
  assert.deepEqual(current.codes, ['AAA1001', 'BBB1002', 'CCC3003', 'TST1205M'])
  assert.deepEqual(current.filters.days, [4])
  const cards = draft.cards({ field: (label, value) => label + ' ' + value, action: () => null })
  const text = cards.at(-1).fields.join('\n')
  assert.deepEqual(parseSelection(text), { ...testInput, codes: current.codes, filters: current.filters })
  assert.deepEqual(parseSelection(text.replaceAll('\n', '')), parseSelection(text))
  assert.throws(() => parseSelection(text.replace('CCC3003', '')))
  assert.throws(() => parseSelection(text + text))
  assert.throws(() => parseSelection(text.slice(0, -3)))
  current.filters.days.length = 0
  assert.deepEqual(draft.exportDraft().filters.days, [4])
})

const book = '<div class="list-body-title">主修课程规定</div><h3>学院</h3><a href="/page/123">测试专业</a>'
const link = (href) =>
  '<div class="list-content"><a href="' + href + '">下载</a><b class="list-title">2026 级</b></div>'
const pdf = '/sites/default/files/2026-01/demo.pdf'
const encode = (text) => new TextEncoder().encode(text)

test('registry only accepts the same origin, allowed paths, a matching cohort and a known PDF', async () => {
  assert.equal(query(testInput).semester, 2)
  assert.throws(() => query({ ...testInput, term: '2650' }))
  assert.equal(handbook(book)[0].id, '123')
  assert.equal(published(link(pdf)).length, 1)
  for (const path of [
    'https://example.org' + pdf,
    '//example.org' + pdf,
    pdf + '?data=1',
    pdf.replace('demo', 'a%2Fb'),
    '/demo.pdf',
  ]) {
    assert.deepEqual(published(link(path)), [])
  }
  const hits = []
  const registry = createRegistry(
    {},
    {
      load: async (url) => {
        const path = new URL(url).pathname
        hits.push(path)
        return encode(path === '/page/22' ? book : path === '/page/123' ? link(pdf) : '%PDF-1.7\nsynthetic')
      },
    },
  )
  await assert.rejects(registry.study(testInput), /未收录或已更新/)
  assert.deepEqual(hits, ['/page/22', '/page/123', pdf])
  registry.dispose()
  await assert.rejects(registry.majors())
})

test('Cordis mounts with admin-only endpoints, no write route, clean reload and disposal', async () => {
  const h = host(true)
  assert.equal((await h.run('status', {}, 'GET')).ok, true)
  assert(![...h.routes.keys()].some((k) => /\/(cart|validate|enroll|register)$/.test(k)))
  assert.equal((await h.run('demo')).ok, true)
  assert.equal(h.cards.size, 4)
  assert.equal((await h.run('export', {}, 'GET')).ok, false)
  assert.equal((await h.run('draft', {}, 'GET')).ok, false)
  assert.equal((await h.run('schedule', { term, records: records(), present: true })).ok, true)
  await h.run('early')
  await h.run('friday')
  assert.equal((await h.run('export', {}, 'GET')).items.length, 3)
  assert.equal((await h.run('parse', '{')).ok, false)
  assert.equal((await h.run('parse', { text: 'x'.repeat(530000) })).ok, false)
  h.plugin.onConfigUpdate({ term, year: 2026, major: '测试专业' })
  assert.equal(h.cards.size, 2)
  h.stop()
  assert.equal(h.ctx.kexuSis, undefined)
  assert.equal(h.routes.size + h.cards.size, 0)
  assert.throws(() => h.api.schedule({ term, records: records() }), /停用/)
})

test('write modes require a target term and explicit consent, and registration is unavailable', async () => {
  const h = host()
  let called = 0
  const task = h.api.createCartTask(async () => {
    called++
  })
  for (const options of [
    { term, mode: 'cart' },
    { mode: 'validate', consent: true },
    { term, mode: 'register', consent: true },
  ])
    await assert.rejects(task.execute([sample], options))
  assert.equal(called, 0)
  h.stop()
})

const fast = { pause: 0, poll: 1, pace: 0, timeout: 40 }
test('signed-in search page returns to cart without asking for a second login or adding an existing class', async () => {
  const h = host()
  let search = true
  const actions = []
  const bridge = async (op, data) => {
    if (op === 'open') return true
    if (op === 'act') {
      actions.push(data.key)
      search = false
      return { ok: true }
    }
    if (op === 'scan')
      return search
        ? { type: 'search', stamp: 'search', term, controls: { returnCart: 'returnCart' } }
        : { type: 'cart', stamp: 'cart', term, controls: {}, cart: [sample] }
    throw Error('unexpected browser operation')
  }
  const result = await h.api
    .createCartTask(bridge, undefined, fast)
    .execute([sample], { mode: 'cart', term, consent: true })
  assert.equal(result.states[0].status, 'existing')
  assert.deepEqual(actions, ['returnCart'])
  h.stop()
})

test('uncertain cart response is not retried', async () => {
  const h = host()
  const log = []
  let state = {
    type: 'cart',
    term,
    stamp: 'cart',
    cart: [],
    entry: { key: 'nbr', value: sample.nbr },
    controls: { enter: 'enter' },
  }
  const bridge = async (op, args) => {
    if (op === 'open') return true
    if (op === 'scan') return state
    log.push(args.key)
    if (args.key === 'enter') {
      state = {
        type: 'options',
        stamp: 'review',
        term,
        codes: [sample.code],
        numbers: [sample.nbr],
        sections: [sample.section],
        identities: [sample],
        controls: { next: 'next' },
      }
      return { ok: true }
    }
    return { error: 'stale' }
  }
  const result = await h.api
    .createCartTask(bridge, undefined, fast)
    .execute([{ nbr: sample.nbr }], { mode: 'cart', consent: true, term })
  assert(!result.ok)
  assert.deepEqual(log, ['enter', 'next'])
  h.stop()
})

test('only one browser task per instance and disposal stops subsequent clicks', async () => {
  const h = host()
  let release
  const pending = new Promise((r) => {
    release = r
  })
  const ops = []
  const bridge = async (op) => {
    ops.push(op)
    return pending
  }
  const task = h.api.createCartTask(bridge, undefined, fast)
  const result = task.execute([sample], { term })
  await assert.rejects(h.api.createCartTask(bridge).execute([sample], { term }), /进行中/)
  h.stop()
  release(true)
  assert.equal((await result).kind, 'stopped')
  assert.deepEqual(ops, ['open'])
})

test('browser adapter never evaluates the school login page or an unrelated site', async () => {
  const h = host()
  let url = 'https://sis.cuhk.edu.cn/sso/login_en.html'
  const denied = () => assert.fail('unexpected navigation or script')
  const bridge = h.api.browserBridge({
    url: () => url,
    isClosed: () => false,
    goto: denied,
    evaluate: denied,
    bringToFront: denied,
  })
  assert.equal((await bridge('scan')).type, 'login')
  url = 'https://example.org/'
  assert.equal((await bridge('scan')).type, 'blocked')
  await assert.rejects(bridge('open'))
  h.stop()
})

test('teacher selection keeps different instructors at identical times, but not repeated offerings', () => {
  const rec = course('AAA1001', '9001', 'Mo 10:30-11:50')
  const row = rec.rows[0]
  row.meetings[0].teacher = '林知夏'
  rec.rows.push(
    { ...row, section: 'L02', nbr: '9002', meetings: [{ time: 'Mo 10:30-11:50', teacher: '叶青' }] },
    { ...row, section: 'L03', nbr: '9003' },
  )
  const raw = schedule({ term, records: [rec] })
  assert.equal(raw.plans.length, 2)
  assert(!JSON.stringify(raw).includes('林知夏'))
  assert.deepEqual(
    raw.plans.map((p) => p.items[0].section),
    ['L01', 'L02'],
  )
  const selected = schedule({ term, records: [rec], locks: { AAA1001: { teacher: '叶青' } } })
  assert.equal(selected.plans.length, 1)
  assert.equal(selected.plans[0].items[0].teacher, '叶青')
  assert.equal(selected.plans[0].items[0].section, 'L02')
  assert.deepEqual(parsePlan(selected.plans[0]).items, selected.plans[0].items)
})
test('whole SIS names, co-teaching, placeholders and disambiguation', () => {
  const h = host()
  const row = {
    teacher: 'WANG, Mei',
    meetings: [{ teacher: 'Wang,   MEI\n李青；王小明 / TBA & Staff | N/A' }, { teacher: '待定、李青' }],
  }
  assert.deepEqual(h.api.teachers(row), ['WANG, Mei', '李青', '王小明'])
  const r = course('AAA1001', '9001', 'Mo 12:00-13:20')
  r.rows[0].meetings[0].teacher = 'WANG, Mei\n李青'
  const options = (teacher) => schedule({ term, records: [r], locks: { AAA1001: { teacher } } })
  assert.equal(options('Wang，MEI').plans.length, 1)
  assert.equal(options('李青').plans.length, 1)
  assert.equal(options('王').plans.length, 0)
  assert.equal(options('Wang').plans.length, 0)
  assert.equal(options('李').plans.length, 0)
  assert.equal(options('WANG, Mei').plans[0].items[0].teacher, 'WANG, Mei')
  for (const bad of [
    '待定',
    'TBA',
    'TBD',
    'Staff',
    'N/A',
    '李青 / 周岚',
    '王\n林',
    '<script>',
    '2',
    ' '.repeat(3),
    ['李青'],
    true,
  ]) {
    assert.throws(() => options(bad), /老师/)
  }
  h.stop()
})
test('a lecturer can teach several groups and cannot override incompatible sections or time filters', () => {
  const solve = (locks, filters = {}) =>
    schedule({ term, records: records().slice(0, 1), locks: { AAA1001: locks }, filters })
  const both = solve({ teacher: '叶青' })
  assert.equal(both.plans.length, 2)
  assert.equal(solve({ teacher: '叶青' }, { early: true, friday: true }).plans[0].items[0].section, 'L02')
  assert.equal(solve({ teacher: '叶青', main: 'L03' }).plans.length, 0)
  assert.match(solve({ teacher: '叶青', main: 'L03' }).errors[0], /固定班次/)
  assert.match(solve({ teacher: '叶青' }, { days: [0] }).errors[0], /周一/)
  assert.equal(solve({ teacher: '未公布姓名' }).plans.length, 0)
  assert.equal(solve({ teacher: '吴桐' }).plans.length, 0)
  assert.equal(solve({ tutTeacher: '叶青' }).plans.length, 0)
  assert.equal(solve({ labTeacher: '吴桐' }).plans.length, 0)
  assert.equal(solve({ teacher: '林知夏', tutTeacher: '吴桐' }).plans[0].items[0].tutTeacher, '吴桐')
})
test('independent tutorial and laboratory teachers must be linked to the chosen lecture', () => {
  const r = records()[0]
  r.rows.push(
    {
      code: r.code,
      nbr: '9005',
      section: 'T02',
      status: 'Open',
      meetings: [{ time: 'Tu 15:00-16:20', teacher: 'Tina Yu' }],
    },
    {
      code: r.code,
      nbr: '9006',
      section: 'P01',
      status: 'Open',
      meetings: [{ time: 'Fr 15:00-16:20', teacher: 'Lee, Al' }],
    },
  )
  r.links['9002'] = { tut: ['9004', '9005'], lab: ['9006'] }
  const solve = (locks) => schedule({ term, records: [r], locks: { AAA1001: locks } })
  const item = solve({ teacher: '叶青', tutTeacher: 'Tina Yu', labTeacher: 'Lee, Al' }).plans[0].items[0]
  assert.deepEqual([item.section, item.tut, item.lab], ['L02', 'T02', 'P01'])
  assert.deepEqual(parsePlan({ term, items: [item] }).items[0], item)
  assert.equal(solve({ teacher: '林知夏', tutTeacher: 'Tina Yu' }).plans.length, 0)
  assert.equal(solve({ teacher: '林知夏', labTeacher: 'Lee, Al' }).plans.length, 0)
  assert.equal(solve({ main: 'L02', labTeacher: 'Tina Yu' }).plans.length, 0)
})
test('CSV, TSV and structured import preserve explicit instructor constraints and reject conflicting pins', () => {
  const csv = '课程代码,班次,任课老师\nAAA1001,L01,"Wong, May"\nAAA1001,T01,陈青\nAAA1001,P01,周红'
  const { items } = parsePlan(csv)
  assert.equal(items[0].teacher, 'Wong, May')
  assert.equal(items[0].tutTeacher, '陈青')
  assert.equal(items[0].labTeacher, '周红')
  assert.deepEqual(parsePlan({ items, term }).items, items)
  assert.deepEqual(
    parsePlan(
      'Course\tSection\tInstructor\tTutor\tLabTeacher\tTut\tLab\nAAA1001\tL01\tWong, May\t陈青\t周红\tT01\tP01',
    ).items,
    items,
  )
  assert.throws(() => parsePlan(csv + '\nAAA1001,T01,张天'), /不一致/)
  assert.throws(() => parsePlan('code,teacher\nAAA1001,Wong, May'), /双引号/)
  for (const wrong of [
    { ...sample, teacher: 'TBA' },
    { ...sample, tutTeacher: '李青' },
    { nbr: '9001', teacher: '李青' },
    { ...sample, teacher: ['李青'] },
  ]) {
    assert.throws(() => parsePlan({ items: [wrong] }))
  }
  const a = { ...sample, teacher: 'Li Li' }
  assert.equal(parsePlan({ items: [a, { ...a, teacher: 'LI  LI' }] }).duplicates, 1)
  assert.throws(() => parsePlan({ items: [a, { ...a, teacher: 'Li Ling' }] }), /多个条目/)
})
test('cart comparison requires independent proof of any requested instructor', () => {
  const item = { ...sample, teacher: 'Wang, Mei', tut: 'T02', tutTeacher: '张同' }
  const compare = (row) => compareCart({ term, plan: { term, items: [item] }, cart: [row] })
  assert.equal(compare({ ...item, teacher: 'WANG, Mei' }).existing.length, 1)
  assert.equal(compare({ ...item, teacher: '' }).review.length, 1)
  assert.equal(compare({ ...item, teacher: 'TBA' }).review.length, 1)
  assert.equal(compare({ ...item, teacher: 'Li Qi / Wang, Mei' }).existing.length, 1)
  assert.equal(compare({ ...item, tutTeacher: '张二' }).review.length, 1)
  assert.equal(compare({ ...item, teacher: 'Wang, Mei Lin' }).review.length, 1)
})
test('cart search checks the exact main, tutorial and lab instructors before any Select action', () => {
  const task = new CartTask(() => {
    throw Error('must not act')
  })
  task.termBound = true
  task.term = term
  const main = { ...sample, meetings: [{ teacher: '林知夏\n陆遥' }], key: 'pick0', status: 'Open' }
  const other = { ...main, nbr: '9002', section: 'L02', key: 'pick1', teacher: '赵荔', meetings: [] }
  const tut = { ...main, nbr: '9004', section: 'T01', key: '', kind: 'TUT', meetings: [{ teacher: '吴桐' }] }
  const lab = { ...main, nbr: '9006', section: 'P01', key: '', kind: 'LAB', meetings: [{ teacher: '沈秋' }] }
  const match = (pins, rows = [main, other, tut, lab]) =>
    task.matchListing({ type: 'results', term, results: rows }, { code: sample.code, ...pins })
  assert.equal(match({ teacher: '赵荔' }).target.nbr, '9002')
  const pins = { ...sample, teacher: '陆遥', tut: 'T01', lab: 'P01', tutTeacher: '吴桐', labTeacher: '沈秋' }
  assert.equal(match(pins).target.tutNbr, '9004')
  for (const bad of [
    { teacher: '赵荔' },
    { teacher: '陆' },
    { tutTeacher: '陆遥' },
    { labTeacher: '吴桐' },
    { tut: 'P01', tutTeacher: '沈秋' },
  ]) {
    assert.throws(() => match({ ...pins, ...bad }), /老师/)
  }
  assert.throws(() => match(pins, [main, other, tut]), /实验班老师/)
  assert.throws(() => match(pins, [{ ...main, meetings: [] }, other, tut, lab]), /讲课老师/)
  assert.throws(() => match({ teacher: '陆遥' }, [main, { ...other, teacher: '陆遥' }]), /多个讲课班/)
})
test('existing cart entry without a visible instructor or a search is review only', async () => {
  const h = host()
  const actions = []
  const result = await h.api
    .createCartTask(
      async (op, opts) => {
        actions.push(op)
        if (op === 'open') return true
        if (op === 'scan') {
          assert.equal(opts.checkTeachers, true)
          return { type: 'cart', stamp: 'cart', term, controls: {}, cart: [sample] }
        }
        throw Error('unexpected click')
      },
      undefined,
      fast,
    )
    .execute([{ ...sample, teacher: '叶青' }], { mode: 'validate', term, consent: true })
  assert.equal(result.ok, false)
  assert.equal(result.states[0].status, 'review')
  assert.match(result.states[0].detail, /老师/)
  assert(!actions.includes('act'))
  h.stop()
})
test('Armory instructor card keeps other constraints, recovers from no solution, and clears one lock', async () => {
  const h = host(true)
  const action = async (name, body) => {
    const r = await h.run(name, body)
    assert.ok(r.ok, r.error)
    return r
  }
  await action('schedule', {
    term,
    records: records(),
    present: true,
    filters: { early: true, friday: true },
  })
  await action('teacherNext')
  assert.equal(h.api.currentPlan().items[0].teacher, '叶青')
  assert.equal(h.api.currentPlan().items[0].section, 'L02')
  await action('teacherGroup')
  await action('teacherNext')
  assert.equal(h.api.currentPlan().items[0].tutTeacher, '吴桐')
  assert.equal(h.api.currentPlan().items[0].teacher, '叶青')
  await action('teacherAny')
  assert(!('tutTeacher' in h.api.currentPlan().items[0]))
  assert.equal(h.api.currentPlan().items[0].teacher, '叶青')
  await action('teacherGroup')
  await action('teacherNext')
  assert.throws(() => h.api.currentPlan(), /没有可导出/)
  await action('teacherNext')
  const picked = h.api.currentPlan()
  assert.equal(picked.items[1].teacher, '何川')
  assert.equal(picked.items[0].teacher, '叶青')
  assert.equal(picked.items[0].section, 'L02')
  await action('teacherPrev')
  assert.throws(() => h.api.currentPlan(), /没有可导出/)
  await action('teacherAny')
  assert.equal(h.api.currentPlan().items[0].teacher, '叶青')
  assert(!JSON.stringify(h.api.metrics()).includes('叶青'))
  await action('home')
  assert.equal(h.cards.size, 2)
  assert.equal((await h.run('teacherNext')).ok, false)
  h.stop()
})

test('local OCR keeps its mandatory review and does not infer an instructor from free text', () => {
  const parsed = parse(
    '2026-27 Term 2\nMATIOIIH - LO 3 （ 2214 ）\nENG 1001 - L01\nTA 101\nTB 202\nCSC1001 L01 T02',
    'ocr',
  )
  assert.equal(parsed.items.length, 3)
  assert.equal(parsed.items[0].code, 'MAT1011H')
  assert.equal(parsed.items[0].section, 'L03')
  assert.equal(parsed.items[0].nbr, '2214')
  assert(parsed.raw.includes('MATIOIIH'))
  assert(parsed.review.some((x) => x.includes('识别')))
  assert(parsed.items.every((x) => !x.teacher))
})

const latePlan = {
  term, career: 'UG',
  items: [sample, {code:'BBB1002',section:'L04',teacher:'老师甲',lab:'P02',labTeacher:'老师乙'},
    {code:'CCC1003',section:'L02'}, {code:'DDD1004',section:'L01'},
    {code:'EEE1005',section:'L01'}, {code:'FFF1006',section:'L03',tut:'T04'}],
}
const myList = {
  term, career:'UG', complete:true, rows: [
    { code:'AAA 1001', section:'L02', nbr:'9500', status:'Enrolled', grade:'SENSITIVE' },
    { code:'AAA1001',section:'T01',status:'已注册' },
    { code:'AAA1001',section:'L03',status:'Dropped' },
    { code:'CCC1003',section:'L01',status:'Wait Listed' },
    { code:'DDD1004',section:'L01',status:'已退选' },
    { code:'EEE1005',section:'L01',status:'Validated' },
    { code:'ZZZ1007',section:'L01',status:'已注册' },
  ],
}
test('Late Add protects other sections, wait lists, unknown labels, drops, and applications', async () => {
  const h=host(true)
  const result=h.api.compareLateAdd({plan:latePlan,roster:myList,pending:['FFF1006']})
  assert.deepEqual(result.counts,{enrolled:1,wait:1,pending:1,dropped:1,missing:1,review:1})
  assert.deepEqual(result.rows.map((r)=>r.status),['enrolled','missing','wait','dropped','review','pending'])
  assert.equal(result.rows[0].different,true)
  assert.deepEqual(result.rows[0].sections,['L02'])
  assert.deepEqual(result.missing.map((c)=>c.code),['BBB1002'])
  assert.equal(result.missing[0].teacher,'老师甲')
  assert.equal(result.missing[0].labTeacher,'老师乙')
  assert.equal(result.rows[3].checked,false)
  assert.equal(h.api.selectedLateAdd(result,['DDD1004'])[0].code,'DDD1004')
  for (const codes of [['AAA1001'],['CCC1003'],['FFF1006'],['EEE1005'],['BBB1002','BBB1002'],[],['NOPE']])
    assert.throws(()=>h.api.selectedLateAdd(result,codes))
  const http=await h.run('late/compare',{plan:latePlan,roster:myList,pending:['FFF1006']})
  assert(http.ok && http.counts.missing===1 && !JSON.stringify(http).includes('SENSITIVE'))
  assert(!JSON.stringify(h.api.metrics()).includes('AAA1001'))
  assert(![...h.routes.keys()].some((r)=>/\/late\/(?:apply|enroll|open|register|validate|act)$/.test(r)))
  h.stop()
})
test('Late Add requires a complete, term-bound schedule. No guess from empty HTML or validation', () => {
  const h=host()
  for (const bad of [{term:'2610'},{career:'TPG'},{career:''},{partial:true},{incomplete:true},
    {complete:false},{rows:[]},{empty:true},{rows:[{code:'???'}]},{rows:[{code:'AAA1001',nbr:'12'},{code:'DDD1004',nbr:'12'}]}])
    assert.throws(()=>h.api.compareLateAdd({plan:latePlan,roster:{...myList,...bad}}))
  assert.equal(h.api.compareLateAdd({plan:latePlan,roster:{...myList,rows:[],empty:true}}).counts.missing,6)
  const missingId=h.api.compareLateAdd({plan:{term,items:[{nbr:'9998'},{code:'ABC3405'}]},roster:myList})
  assert.equal(missingId.counts.review,2)
  assert.throws(()=>h.api.compareLateAdd({plan:latePlan,roster:myList,pending:['XXX1100']}))
  h.stop()
})
test('Late Add parses English/Chinese SIS List View and plain codes without grade or contact fields', () => {
  const h=host()
  const parse=(text)=>h.api.parseRoster({text,term})
  const list=parse('2026–27 第二学期 | 本科生\nAAA 1001 - Demo\n状态\t学分\t评分\n已注册\t3\tPRIVATE_TEXT\n课程号码\t区段\t组件\n9001\tL01\t讲演\n9043\tT01\t辅导\nBBB 1002 - Title\nStatus\tUnits\nWaitlisted\t3\nClass Nbr\tSection\n9020\tL03')
  assert.deepEqual(list.rows,[{code:'AAA1001',section:'L01',nbr:'9001',status:'enrolled'},{code:'BBB1002',section:'L03',nbr:'9020',status:'wait'}])
  assert(!JSON.stringify(list).includes('PRIVATE_TEXT'))
  const simple=parse('AAA1001\nBBB1002 L03 候补\nCCC 1003 已申请\nDDD1004,L01,Dropped\nEEE1005 未选上')
  assert.deepEqual(simple.rows.map((r)=>r.status),['enrolled','wait','pending','dropped','missing'])
  for (const t of ['','购物车\nAAA1001 L01','AAA1001 OK to Add.','AAA1001\nBAD','2026-27 Term 1\nAAA1001',
    '2026-27 Term 2 | RPG\nAAA1001','AAA1001 L01 不明状态','AAA1001\nBBB1002 未通过','AAA1001\nStatus\tunits\nA\t3',
    'My Class Schedule\nAAA 1001 - Demo\nStatus\tUnits\nEnrolled\t3\nBBB 1002 - Other'])
    assert.throws(()=>parse(t),undefined,t)
  h.stop()
})
test('Read-only SIS term selection verifies course level and stable schedule twice, then releases Cordis', async () => {
  const h=host()
  let selected=false,shown=false,reads=0
  const ops=[]
  const bridge=async(op,arg)=>{
    if (op==='listOpen')return true
    if (op==='listAct') {
      ops.push(arg.key)
      if (arg.key==='listTerm1')selected=true
      if (arg.key==='listGo')shown=true
      return {ok:true}
    }
    assert.equal(op,'listScan')
    if (shown) {
      reads++
      return {type:'schedule',...myList}
    }
    return {type:'listTerms',stamp:'s',terms:[{term,career:'TPG',enabled:true},{term,career:'UG',enabled:true,checked:selected}]}
  }
  const task=h.api.createLateAddTask(bridge,()=>{},{poll:0})
  const before=JSON.stringify(latePlan)
  const result=await task.execute({plan:latePlan})
  assert.equal(result.counts.missing,2)
  assert.equal(reads,2)
  assert.deepEqual(ops,['listTerm1','listGo'])
  assert.equal(h.api.metrics().busy,false)
  assert.equal(JSON.stringify(latePlan),before)
  h.stop()
})
test('Late Add rejects an enrolled class on final recheck before any cart action, explicit consent required', async () => {
  const h=host()
  const ops=[]
  const create=()=>h.api.createLateAddTask(async(op)=>{
    ops.push(op)
    return op==='listScan'?{type:'schedule',...myList}:true
  },()=>{},{poll:0})
  const data={plan:latePlan,codes:['AAA1001']}
  await assert.rejects(create().execute(data,{mode:'validate'}))
  await assert.rejects(create().execute(data,{mode:'register',consent:true}))
  assert.equal(ops.length,0)
  await assert.rejects(create().execute(data,{mode:'validate',consent:true}),/已选/)
  assert.deepEqual(ops,['listOpen','listScan','listScan'])
  h.stop()
})
test('Late Add does not infer a list on session expiry, repeated empty reads or stop', async () => {
  const h=host()
  const make=(value)=>h.api.createRosterTask(async(op)=>op==='listScan'?value:true,()=>{},{poll:0,timeout:30})
  await assert.rejects(make({type:'login'}).execute({term,requireSession:true}),/登录/)
  await assert.rejects(make({type:'schedule',...myList,rows:[]}).execute({term}),/空白/)
  await assert.rejects(make({type:'schedule',...myList,term:'2610'}).execute({term}),/学期/)
  await assert.rejects(make({type:'schedule',...myList,career:'TPG'}).execute({term}),/学期/)
  const task=make({type:'busy'})
  const pending=task.execute({term})
  await assert.rejects(make({type:'busy'}).execute({term}),/已有/)
  task.stop()
  await assert.rejects(pending,/停止/)
  assert(!h.api.metrics().busy)
  h.stop()
})

test('Late Add keeps instructor order and internal commas, and rejects mismatched localized term headers', () => {
  const h=host()
  assert.deepEqual(h.api.teachers({meetings:[{teacher:'Wang, Fang,\nLiu, Su'}]}),['Wang, Fang','Liu, Su'])
  const read=(text)=>h.api.parseRoster({term,career:'UG',text})
  for (const t of ['2026–27 第一学期 | 本科生','2026—2027 Semester 1','2026-27 Term 2 / TPG','学期代码 2610']) {
    assert.throws(()=>read(t+'\nMy Class Schedule\nAAA 1001 - Demo\nStatus\tUnits\nEnrolled\t3'))
  }
  assert.throws(()=>read('AAA1001\nNext page'))
  assert.throws(()=>read('My Class Schedule\nAAA1001 BBB1002\nStatus\tUnits\nEnrolled\t3'))
  assert.equal(read('学期 2620 | UG\nAAA1001 L01 Wait Listed #2').rows[0].status,'wait')
  assert.equal(read('学期 2620\nAAA1001 001 申请中').rows[0].section,'001')
  h.stop()
})
test('Late Add requires consecutive stable readings across login and does not reuse a finished task', async()=>{
  const h=host()
  const before={type:'schedule',...myList}
  const steps=[before,{type:'login'},{type:'home'},before,{type:'busy'},before,before]
  const seen=[]
  const reader=h.api.createRosterTask(async(op)=>{
    seen.push(op)
    return op==='listScan'?steps.shift():true
  },()=>{},{poll:0})
  const roster=await reader.execute({term})
  assert.equal(roster.rows.length,myList.rows.length)
  assert.equal(steps.length,0)
  assert.equal(seen.filter((op)=>op==='focus').length,1)
  await assert.rejects(reader.execute({term}),/重新发起/)
  h.stop()
})
test('Late Add never resumes a cart write through a new sign-in, or silently accepts an empty list', async()=>{
  const h=host()
  const ops=[]
  const task=(roster)=>h.api.createLateAddTask(async(op)=>{
    ops.push(op)
    if (op==='listScan')return {type:'schedule',...roster}
    return op==='scan'?{type:'login'}:true
  },()=>{},{poll:0,pause:0})
  const data={plan:latePlan,codes:['BBB1002']}, opts={mode:'validate',consent:true}
  await assert.rejects(task({...myList,rows:[],empty:true}).execute(data,opts),/为空/)
  assert(!ops.includes('open'))
  const {result}=await task(myList).execute(data,opts)
  assert(!result.ok)
  assert.match(result.message,/登录状态/)
  assert(!ops.includes('act')&&!ops.includes('focus'))
  assert(!h.api.metrics().busy)
  h.stop()
})
test('Late Add compares all combinations of statuses independently of lecture/tutorial row order',()=>{
  const h=host()
  const states=['enrolled','wait','pending','unknown','dropped','missing']
  const priority=['enrolled','wait','pending','review','dropped','missing']
  for(const [i,x] of states.entries())for(const [j,y] of states.entries())for (const local of [false,true]){
    const code='AAA1001'
    const data=h.api.compareLateAdd({plan:{term,items:[{code,section:'L02',tut:'T01',wait:true}]},
      roster:{term,career:'UG',complete:true,rows:[{code,section:'T01',status:x},{code,section:'L03',status:y}]},
      pending:local?[code]:[]})
    const expected=priority[Math.min(i,j,local?2:5)]
    assert.equal(data.rows[0].status,expected)
    assert.equal(data.rows[0].checked,expected==='missing')
    assert.equal(data.rows[0].selectable,['missing','dropped'].includes(expected))
    assert.equal(data.missing.length,Number(expected==='missing'))
    if(data.missing.length)assert(data.missing[0].wait)
  }
  h.stop()
})

test('Late Add requires a separate deliberate re-add for a previously dropped class', async () => {
  const h=host()
  const seen=[]
  const create=()=>h.api.createLateAddTask(async(op)=>{
    seen.push(op)
    if (op==='listScan')return {type:'schedule',...myList}
    if (op==='scan')return {type:'closed'}
    return true
  },()=>{},{poll:0,pause:0})
  const input={plan:latePlan,codes:['DDD1004']}
  const opts={mode:'validate',consent:true}
  await assert.rejects(create().execute(input,opts),/退选记录/)
  assert(!seen.includes('open'))
  const result=await create().execute(input,{...opts,readd:input.codes})
  assert.equal(result.result.kind,'closed')
  assert(!seen.includes('act'))
  h.stop()
})
test('Late Add expands a recognized display filter once and re-reads both stable snapshots',async()=>{
  const h=host()
  let applied=false, actions=0, reads=0
  const task=h.api.createRosterTask(async(op,args)=>{
    if (op==='listScan'){
      if (!applied)return {type:'listFilters',term,career:'UG',stamp:'filter'}
      reads++
      return {type:'schedule',...myList}
    }
    if (op==='listAct'){
      assert.equal(args.key,'listFilters')
      assert.equal(args.stamp,'filter')
      actions++
      applied=true
    }
    return true
  },()=>{},{poll:0})
  const roster=await task.execute({term})
  assert.equal(roster.rows.filter((r)=>r.status==='dropped').length,2)
  assert.equal(actions,1)
  assert.equal(reads,2)
  h.stop()
})

test('SDK v1 publishes a tab, command, icon and five form fields with matching defaults', async () => {
  const h = host(true)
  assert.equal(manifest.version, h.plugin.version)
  assert.equal(manifest.apiVersion, 1)
  assert.equal(manifest.icon, 'icon.svg')
  assert.ok(manifest.capabilities.includes('ui:tab'))
  assert.equal(h.tabs.get(manifest.id).label, '课序')
  assert.equal(h.commands.get('kexu-sis.open').tab, manifest.id)
  const schema = manifest.configSchema
  assert.equal(schema.v, 1)
  const form = Object.fromEntries(schema.fields.map((f) => [f.key, f.default]))
  assert.deepEqual(form, { major: '金融工程', year: 2026, term, early: false, friday: false })
  const home = () => h.cards.get('kexu-sis.0')
  h.plugin.onConfigUpdate({ ...form, major: 'FE', term: '2610', early: true, friday: true })
  assert.ok(home().fields.some((f) => f.value.endsWith('第一学期 · 2610')))
  assert.ok(home().fields.some((f) => f.value === '10 点后 · 周五休息'))
  assert.equal((await h.run('demo')).ok,true)
  assert.ok(home().fields.some((f) => f.label === '周五' && f.value === '无课'))
  for (const c of h.cards.values()) {
    assert.ok(c.actions.every((a) => a.method === 'POST' && a.endpoint.startsWith(prefix + '/')))
  }
  h.stop()
  assert.equal(h.tabs.size + h.commands.size + h.cards.size + h.routes.size, 0)
})

test('a disabled plugin can recover from invalid saved settings without loading the wrong term', async () => {
  const h = host(true, {year:2027, term})
  const first = () => h.cards.get('kexu-sis.0')
  assert.equal(first().badge,'待修改')
  assert.deepEqual(first().actions,[])
  assert.equal((await h.run('handbook')).ok,false)
  h.plugin.onConfigUpdate({year:2026, term})
  assert.equal(first().badge,'待选课')
  for (const invalid of [{ major: ' ' },{ major:'<invalid>' },{term:'2650'},{year:2027},{friday:1},{early:'true'}]) {
    assert.throws(() => h.plugin.onConfigUpdate(invalid))
    assert.ok(first().fields.some((f)=>f.label==='请核对'))
    assert.ok(first().fields.some((f)=>f.value.includes('2620')))
  }
  h.plugin.onConfigUpdate({term:'2610'})
  assert.ok(first().fields.every((f)=>f.label!=='请核对'))
  h.stop()
})

test('explicit unchecked form boxes override nested v1.2 Friday and early settings', async () => {
  const filters = {early:true, friday:true, days:[0,4]}
  const h = host(true, {filters})
  const cond = () => h.cards.get('kexu-sis.0').fields.find((f)=>f.label==='排课条件').value
  assert.equal(cond(),'10 点后 · 周五休息')
  h.plugin.onConfigUpdate({filters, early:false, friday:false})
  assert.equal(cond(),'允许早课 · 允许周五')
  await h.run('demo')
  assert.equal(h.cards.get('kexu-sis.0').fields.find((f)=>f.label==='周一').value,'无课')
  assert.deepEqual(filters.days,[0,4])
  h.stop()
})

function boardFixture() {
  const cards = new Map()
  const board=createBoard({ui:{registerCard(c) {
    cards.set(c.id,c)
    return () => {if(cards.get(c.id)===c)cards.delete(c.id)}
  }}},true,true)
  const config={...testInput,filters:preferences({})}
  board.configure(config)
  return {cards,board,config}
}
test('time-only updates keep all choices and copyable rows. Changing cohorts discards stale choices',async()=>{
  const {board,cards,config}=boardFixture()
  await board.act('handbook',{study:async()=>selectedStudy})
  for(const k of ['pick0','nextItem','pick0','nextItem','pick1'])await board.act(k)
  const before=board.exportDraft()
  board.configure({...config,filters:preferences({friday:true,early:true})})
  const card=cards.get('kexu-sis.2')
  const text=card.fields.map(f=>f.label+f.value).join('')
  const parsed=parseSelection(text)
  assert.deepEqual(parsed.codes,before.codes)
  assert.deepEqual(parsed.filters.days,[4])
  assert.equal(parsed.filters.early,true)
  board.configure({...config,year:2025})
  assert.equal(cards.size,2)
  assert.throws(()=>board.exportDraft(),/请先/)
  board.dispose()
})

test('older handbook responses cannot overwrite later settings or re-mount after disposal',async()=>{
  const {board,cards,config}=boardFixture()
  let resolve
  const delayed={study:()=>new Promise((ok)=>{resolve=ok})}
  const p=board.act('handbook',delayed)
  assert.equal(cards.get('kexu-sis.0').badge,'读取中')
  await assert.rejects(board.act('majors',{}),/稍后/)
  await board.act('term')
  resolve(selectedStudy)
  await assert.rejects(p,/已变化/)
  assert.ok(cards.get('kexu-sis.0').fields.some(f=>f.value.includes('2710')))
  board.configure(config)
  await assert.rejects(board.act('majors',{majors:async()=>{throw TypeError('untrusted detail')}}))
  assert.ok(cards.get('kexu-sis.0').fields.some(f=>f.value.includes('未能读取')))
  assert.ok(!JSON.stringify([...cards.values()]).includes('untrusted detail'))
  const q=board.act('handbook',delayed)
  board.dispose()
  resolve(selectedStudy)
  await assert.rejects(q,/已变化/)
  assert.equal(cards.size,0)
})

test('a replacement read can start immediately after an in-flight read is cancelled',async()=>{
  const {board,cards,config}=boardFixture()
  let resolve
  const first=board.act('handbook',{study:()=>new Promise((ok)=>{resolve=ok})})
  board.configure({...config,major:'新专业'})
  await board.act('handbook',{study:async()=>({...selectedStudy,major:'新专业'})})
  resolve(selectedStudy)
  await assert.rejects(first,/已变化/)
  assert.equal(cards.get('kexu-sis.0').title,'课序 · 新专业')
  board.dispose()
})
