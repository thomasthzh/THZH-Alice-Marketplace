# 课序 · 港中深 SIS 排课助手

`kexu-sis` 1.3.0 是面向香港中文大学（深圳）本科生的社区插件，使用 AL-1S Cordis SDK v1。可在 Alice 中读取学校修读计划、选择方向和课程、保存时间偏好。真实开课班次、老师和购物车由独立的学校窗口核对。

## 在 Alice 24.1 中开始

1. 手动安装时，将完整的 `kexu-sis` 文件夹放入 `~/.thzh-alice/plugins/`。Windows 可在资源管理器地址栏输入 `%USERPROFILE%\.thzh-alice\plugins`。文件夹内应直接看到 `alice-plugin.json`、`icon.svg` 和 `index.mjs`。旧包先停用，在插件目录以外备份，再整体替换。不要把新旧两份同时留在扫描目录，不使用目录联接。
2. 打开 Alice 桌面控制台的「插件中心 → 已安装」，点「重扫外部插件」。在「课序 · 港中深 SIS 排课助手」旁点「启用」。行内显示「运行中」后，左侧会出现「课序」。
3. 点「详情」，在「插件配置」填本科专业、入学年份和四位学期代码，可勾选「不要早八（10 点前）」和「周五没课」。点「保存配置」。初始值为金融工程、2026 级、`2620`，并非从 SIS 读取的个人信息。学年起始年份后两位加 `10` 或 `20` 分别代表第一、第二学期。比如 `2620` 是 2026–27 学年第二学期。
4. 进入「课序 → 读取修读计划」。用「换方向」切换专业方向。「上一项 / 下一项」切换体育、替代课、选修等要求。「上一组 / 下一组」浏览同一要求下的更多选项。遇到编号按钮，按上方同号条目选择。体育项目有多个课号时，按本人修读限制再选班别。
5. 「本学期清单」显示门数并提示可以复制后，选中整张卡片的文字按 Ctrl+C，在 [Windows 课序工作台](https://github.com/deliciouskfc/kexu-sis/releases/tag/v1.6.0) 主界面按 Ctrl+V。会带入专业、入学年、学期、课号和两项时间偏好，仅填入快速排课。然后点「生成课表」，在独立 SIS 窗口完成登录并核对。用「选老师 / 班次」选讲课、辅导或实验老师，核对方案后再执行加车和验证。

「专业与年级」和「下学期」只改变当前会话。只修改时间偏好并保存会保留同专业、入学年与学期的选课结果。更换任一基础条件、返回首页、停用或重载前，请先复制要保留的清单。长期配置由 Alice 管理。插件本身不会读取剪贴板。

「试排示例」使用虚构班次和姓名，不能导出正式方案。在「选老师」卡片点「换组」切换课程或课型，「上一位 / 下一位」切换老师，「不限」解除当前课型的限制。仅选择老师时会在该老师的班次中寻找组合，冲突时可手动调整。可信宿主也可提供当期班次，在同一套卡片中选择并导出方案。

**普通 Alice 卡片不接管浏览器。** 读取本人 SIS、加车及验证需要工作台或可信宿主提供学校窗口。多因素认证和验证码由本人在学校窗口完成。插件不读取个人浏览器配置、密码或 Cookie，不通过 HTTP 发起 SIS 写入。其他宿主可用 `sis.parseSelection(text)` 解析清单文字。复杂的自定义条件须用 `sis.currentSelection()` 保留。

## 版本与故障排查

- 1.3.0 补齐强制图标和 `apiVersion: 1`。Alice 24.1 的加载器会拒绝缺少图标的旧包。看到旧版或没有课序时，检查文件层级、图标和重复目录，再重扫。保留面向 23.1 和 24.0 内核的服务接口。旧版控制台的卡片展示随宿主而异，独立页和表单建议使用 24.1。源码测试需 Node.js 22 及以上。
- 无法查询时先检查专业全称、入学年份和目标学期。计划仅覆盖入学后的第一至第七学年，当前只支持常规两学期。请按页面提示核对教务处是否已发布适用文件。
- [图文操作指南](https://github.com/deliciouskfc/kexu-sis/blob/main/docs/alice-plugin.md)含安装位置、配置、课表与补选步骤。

## 接入本机宿主

插件提供 Cordis 服务 `kexuSis`，无运行时 npm 依赖。调用插件在 `inject.required` 中声明 `kexuSis`，再从 `ctx.kexuSis` 取服务。宿主可选提供 `ui` 和 `http`。两者都没有时仍可直接调用服务。

### 直接导入预选课表

```js
const sis = ctx.kexuSis
const plan = sis.parsePlan({ text: '学期 2620\nAAA1001 L01 T01\nBBB1002 L02' })
const diff = sis.compareCart({
  term: plan.term,
  plan,
  cart: [{ code: 'AAA1001', section: 'L01', nbr: '9001', tut: 'T01' }],
})
// diff.existing、diff.pending、diff.review 分别为已在购物车、待加入、需人工核对。
```

示例课号和班号均为虚构。支持纯文本、带表头的 CSV / TSV、JSON 文本或 `{term, career, items}`。每项可填 `code`、`section`、`nbr`、`tut`、`lab`、`wait`。另有三个可选字段。

| 表头 | JSON 字段 | 填写要求 |
| --- | --- | --- |
| 讲课老师 | `teacher` | 同行需有课程代码。若同一老师有多个班，先排课或补上讲课班 |
| 辅导老师 | `tutTeacher` | 同时填写课程代码和对应辅导班 |
| 实验老师 | `labTeacher` | 同时填写课程代码和对应实验班 |

每栏只填一位老师在 SIS 的完整显示姓名，留空表示不限。CSV 中含逗号的姓名需用双引号括起，如 `"Wang, Mei"`。工作台的 Excel 模板也支持这三列。请先展示导入结果、`duplicates` 和 `review`，供本人核对。相同课程的多个主班不能同时加入。一次上限为 40 门。

### 从官网生成清单

```js
const form = { major: '金融工程', year: 2026, term: '2620' }
const study = await sis.study(form)
// 用 study.streams、study.sports 提供可选项，以下仅示范一次明确选择。
const selection = { stream: '量化金融', alternatives: ['MAT1002', 'STA2001'], sport: 'PED1201' }
const draft = sis.selectCourses(study, selection)
```

也可直接用 `await sis.quick({ ...form, selection })`。若传入 `records`，此调用会接着排课。手动选择学年或跨校区课程时使用 `selection.manual`，分组选择选修课用 `selection.electives`（每组一个数组）。`selection.extra` 可补充其他课程。若已在课序页完成选择，调用 `sis.currentSelection()` 读取当前的 `term`、`codes`、`filters` 和来源，无需再次填写。

### 仅用本机班次排课

```js
const result = sis.schedule({
  term: '2620', present: true,
  filters: { early: true, friday: true, pref: 'compact' },
  locks: { AAA1001: { teacher: '叶青', tutTeacher: '吴桐' } },
  records: [{
    code: 'AAA1001',
    rows: [
      { section: 'L01', nbr: '9001', status: 'Open', meetings: [{ time: 'MoWe 10:30-11:50', teacher: '叶青' }] },
      { section: 'L02', nbr: '9002', status: 'Open', meetings: [{ time: 'MoWe 10:30-11:50', teacher: '林知夏' }] },
      { section: 'T01', nbr: '9004', status: 'Open', meetings: [{ time: 'Tu 14:00-14:50', teacher: '吴桐' }] },
    ],
    links: {
      '9001': { tut: ['9004'], lab: [] },
      '9002': { tut: ['9004'], lab: [] },
    },
  }],
})
```

- `early` 排除 10:00 前开始的课，`late` 排除 18:00 后结束的课，`weekend` 排除周末。用 `days: [4]` 排除周五。星期从周一的 0 开始。自定义禁排时段如 `blocks: [{day: -1, start: 720, end: 810}]` 表示每天 12:00–13:30，时间均按校园当地时间计算。
- `pref` 可取 `compact`（少空档）、`few`（少上课日）、`sleep`（晚开始）或 `balanced`（均衡）。`locks: {AAA1001: {main: 'L01', tut: 'T01'}}` 可固定班次。`period` 可填在每条 meeting 内，例如 `2027-01-11 - 2027-04-23`。
- `locks` 可以分别指定 `teacher`、`tutTeacher`、`labTeacher`，也可以同时固定兼容的班次。未固定班次时由排课器自动搭配。上述例子会选中 L01 与 T01。将 `teacher` 改为 `林知夏` 后则会选择同一时间的 L02 与 T01。导出方案的 `items` 只保留明确指定的老师。
- `sis.teachers(row)` 返回一个班次的授课老师姓名，`sis.byTeacher(rows)` 将班次按老师分为 `{ name, rows }`。应先筛选同一课程的同一课型。可在班次或 `meetings` 中提供 `teacher` 或 `instructor`。合教姓名用换行或分号分开，任一位均可作为条件。匹配完整姓名，忽略英文大小写、全半角和多余空格，保留英文姓名中的逗号。`Staff`、`TBA` 和「待定」不能用来指定老师。SIS 显示同名时请再指定班次。
- 只采用已开放、有明确上课时间及关联关系的组合。带辅导或实验班的课程须提供已核对的 `links`。班号为字符串。每次最多 30 门、总计 900 个班次。默认返回至多 6 种不同的时间与老师组合，`keep` 可设为 1–10。如果 `truncated` 为真，搜索尚未穷尽。没有可行组合时查看 `errors`。
- `present: true` 将结果展示在课序页，供本人调条件和选择方案。用 `sis.currentPlan()` 读取当前方案。省略此参数时只返回结果，适合不希望在共享界面展示课表的宿主。

### 查询 SIS、加车及验证

宿主在本机创建一个独立、可见的 Playwright Page 或同接口标签页，传入空白页或 SIS 本人窗口。页面的创建和关闭由宿主管理。以下示例分为查询和确认两个阶段。

```js
const bridge = sis.browserBridge(page)
const query = sis.createPlannerTask(bridge, onProgress)
const catalogue = await query.execute({ ...sis.currentSelection(), present: true })
// 查看 catalogue.plans 和 catalogue.errors。
// incomplete 为真表示达到关联班查验上限，只保留已核实的组合。
```

```js
// 由宿主在本人核对清单后调用。不得把此函数开放为远程动作。
async function addConfirmed(plan, confirmed) {
  if (confirmed !== true) return
  const task = sis.createCartTask(bridge, onProgress)
  return task.execute(plan.items, {
    term: plan.term, career: plan.career, mode: 'validate', consent: confirmed,
  })
}
```

- `onProgress(kind, data)` 可选。绑定停止按钮到任务的 `stop()`。一个实例同时只运行一个 SIS 任务，任务只能执行一次。可传入已核对的 `parsePlan` 结果或 `sis.currentPlan()`。
- 默认 `inspect` 只检查购物车入口，`catalog` 按当期目录核对班号，`cart` 逐门加车，`validate` 加车后仅勾选并验证本次确认的课程。后两种均须提供学期和本次的 `consent: true`。检查每一行的 `status`、`detail` 及汇总的 `ok`，验证通过不代表已注册。
- 若课表同时给出课程代码和主班，按这两项在目标学期核对数字班号，反馈更新前后的班号。存在多种关联班时必须指明所需班次。已在车内的班次不会重复加入，冲突项会保留原样。页面发生变化、身份无法唯一确认或写入后结果不明时停止，不重试不明确的提交。停止无法撤销已发出的请求。
- 指定老师后，加车前会按当期课程目录核对讲课、辅导和实验班的授课人。目标已在车内时先只读复核。老师变更、未公布或无法核对时保留原购物车中的课程，提示人工核对，绝不自动替换。仅做 `compareCart` 比对时，快照中缺少指定老师的记录会进入 `review`。
- 登录后停在搜课页时，插件会寻找明确的返回购物车入口。它只在限定的学校 SIS 页面操作。碰到验证码或重新登录会等待本人在学校窗口处理，不识别验证码。

### 加退课周补选 · Late Add

1.2.0 新增按课号比对预选清单和同学期正式课表的服务。工作台从「Late Add 补选」进入。课序页显示入口说明，个人课程比对由本机工作台或可信宿主完成。下面使用离线测试课号。

```js
const planForAD = sis.parsePlan({text: '学期 2620\nAAA1001 L01\nBBB1002 L02\nCCC1003 L03 T01'})
const roster = sis.parseRoster({term: '2620', career: 'UG', text: 'AAA1001 L02 已注册\nBBB1002 候补'})
const diffAD = sis.compareLateAdd({plan: planForAD, roster, pending: []})
// diffAD.missing 只剩 CCC1003。保留 AAA1001 已选的其他班及 BBB1002 的候补位置。
```

- 只把本人核对过的完整列表传给 `parseRoster`。独立数据源也可传 `{term, career, complete:true, rows:[{code, section, nbr, status}]}`。明确空课表才可设置 `empty:true` 和空数组。省略班次或班号仍可保护已有的课程。
- `rows` 包含预选数据、状态、理由、班次差异、`selectable` 和默认勾选值 `checked`。已选、候补、申请中及状态不明的课程不可补加。有退选记录的课程默认不选。仅有数字班号时，先补齐课号。用 `pending` 传入学生已提交申请的课号，不会向学院提交申请。
- `sis.createRosterTask(bridge, onProgress).execute({term, career})` 只读取学校「我的课程表」。`sis.createLateAddTask` 默认读取并比对。每次操作创建新任务。用 `task.stop()` 停止未执行步骤。

```js
const result = await sis.createLateAddTask(bridge, onProgress).execute({plan: planForAD})
// 将 result.rows 显示给本人选择，不要直接执行返回的默认清单。
async function validateLateSelection(plan, codes, pending, readd, consent, confirmEmpty) {
  if (consent !== true) return
  const task = sis.createLateAddTask(bridge, onProgress)
  return task.execute({plan, codes, pending}, {
    mode: 'validate', consent, readd, confirmEmpty,
  })
}
```

执行时重新读取正式课表。若本次要恢复已退选课程，`readd` 必须与单独确认恢复的课号一致。本学期正式课表为空时还需 `confirmEmpty: true`。登录变化、身份或学期不明、列表未完全展开时停止。插件只支持 `inspect` 和 `validate`，没有正式注册、删除、退课或提交学院申请的操作。学校页面的人工验证由学生处理。浏览器仅操作限定的课程列表及购物车界面，不读取密码或登录 Cookie。

加退课周、需学院审批的加课和截止后的逾期加课适用不同流程。请查看[教务处规定](https://registry.cuhk.edu.cn/page/24)和[加课申请说明](https://registry.cuhk.edu.cn/faq/162/search)。

## 数据来源及边界

- 来源为港中深教务处[本科生手册](https://registry.cuhk.edu.cn/page/22)、[金融工程](https://registry.cuhk.edu.cn/page/62)及[体育课程](https://registry.cuhk.edu.cn/page/367)等公开页面和页面列出的 PDF。加载插件本身不会发起请求。主动查阅时仅访问该站的手册页面和指定目录的 PDF，不携带凭据，不跟随重定向，每次下载限时 12 秒。公开信息保存在实例内存中，缓存至多 32 项、最长 6 小时。
- `requirements.json` 以官网 PDF 的完整 SHA-256 和专业页面编号对应课程代码、组合规则、方向、体育项目及原文页码，涵盖 2023–2026 级中已收录的 99 份专业文件和 2 份体育文件。未打包 PDF、个人课表或 SIS 班次。并非每个专业在每个入学年都有适用文件。
- 文件未收录或发生改变时，不会沿用旧文件的数据。宿主可传入 `sis.study(form, {readPdf})`。异步函数 `readPdf(bytes, signal)` 返回逐页文字坐标，每页为 `[x, y, text, width, height]` 数组，原点在左上角。也可用 `sis.fromPages(form, majorPages, pePages)` 在本机解析，使用 `registry.mjs` 的 `courseFacts` 和 `curriculum.mjs` 的 `sports` 复核事实索引。
- 修读计划是建议。方向、跨校区安排、脚注、通识要求、先修资格、已修学分和实时名额应以对应年级的官网原文、个人学业记录和 SIS 结果为准。未找到适用的体育表时会提示另行核对。

## 控制面及卸载

所有路由都注册在 Alice 已有的 `/__alice/ext/kexu-sis/` 下，要求宿主管理员认证。请求体限 512 KiB，响应设置 `no-store`。插件不启动监听器。

| 方法 | 相对路径 | 用途 |
| --- | --- | --- |
| GET | `status`、`draft`、`export` | 查看计数、读取已选清单或当前正式方案 |
| POST | `parse`、`schedule`、`compare` | 解析预选课表、按提供的班次排课、比对购物车快照 |
| POST | `late/compare` | 仅比对请求提供的预选清单和正式课表快照，不连接 SIS |
| POST | `study`、`quick` | 读取官网修读计划、按本人选择生成清单或课表 |

其余 POST 端点只用于声明式卡片动作。没有 HTTP 接口可以连接个人浏览器、传入脚本、查询本人 SIS 或操作购物车。进程内的浏览器适配器仅供可信宿主使用。请勿把登录凭据传给插件。停用时中止官网读取，停止后续 SIS 步骤，并回收服务、独立页、卡片、状态、命令、路由和缓存。卸载时先停用，再移除插件目录并重扫。

## 离线测试

在市场仓库根目录运行 `node --test plugins/kexu-sis/plugin.test.mjs`。测试使用合成课程、模拟网页状态和内存中的教务处样本，无需学校账号或外部网络。
