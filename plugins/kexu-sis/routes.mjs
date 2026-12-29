import { prefix, id } from './board.mjs'
import { ensure, object } from './planner.mjs'

const maxBytes = 512 * 1024
async function body(req, readBody) {
  let raw
  if (readBody) raw = await readBody(req, maxBytes)
  else if (req?.body !== undefined) {
    if (object(req.body)) raw = JSON.stringify(req.body)
    else raw = req.body
  } else if (req?.[Symbol.asyncIterator]) {
    const pieces = []
    let bytes = 0
    const decoder = new TextDecoder()
    for await (const chunk of req) {
      const part = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk
      bytes += part.byteLength
      ensure(bytes <= maxBytes, '请求体过大。')
      pieces.push(decoder.decode(part, { stream: true }))
    }
    raw = pieces.join('') + decoder.decode()
  }
  if (raw instanceof Uint8Array) raw = new TextDecoder().decode(raw)
  if (!raw) return {}
  ensure(typeof raw === 'string' && new TextEncoder().encode(raw).length <= maxBytes, '请求体过大。')
  const data = JSON.parse(raw)
  ensure(object(data), '请使用 JSON 对象。')
  return data
}

// The desktop router calls handler({req,res,sendJson,readBody,...}).
// The thin SDK also documents handler(req,res). Neither style changes auth.
function handler(method, run) {
  return async (request, response) => {
    const { req, res, sendJson, readBody, allowTs } =
      request?.req && request?.res ? request : { req: request, res: response }
    let status = 200,
      out
    try {
      const input = method === 'GET' ? {} : await body(req, readBody)
      out = { ok: true, ...(await run(input)) }
    } catch (e) {
      status = e?.statusCode === 413 || e?.message === '请求体过大。' ? 413 : 400
      const error =
        status === 413
          ? '请缩小输入，最多 512 KiB。'
          : e instanceof SyntaxError
            ? 'JSON 格式有误。'
            : e?.name === 'TimeoutError' || e?.name === 'AbortError'
              ? '读取超时或已取消。'
              : e?.name === 'Error' && /[\u3400-\u9fff]/.test(e.message)
                ? e.message.slice(0, 210)
                : '无法完成请求，请检查输入或教务处网络。'
      out = { ok: false, error }
    }
    res?.setHeader?.('Cache-Control', 'no-store')
    if (typeof sendJson === 'function') return sendJson(req, res, status, out, allowTs)
    const encoded = JSON.stringify(out)
    if (!res?.writeHead || !res?.end) return encoded
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(encoded)
  }
}

export function registerRoutes(ctx, api, board) {
  const mount = (method, name, fn) =>
    ctx.effect(() =>
      ctx.http.route(method, prefix + '/' + name, handler(method, fn), { owner: id, auth: 'admin' }),
    )
  mount('GET', 'status', () => ({ ...api.metrics(), summary: '课序已启用' }))
  mount('GET', 'draft', api.currentSelection)
  mount('GET', 'export', api.currentPlan)
  mount('POST', 'parse', api.parsePlan)
  mount('POST', 'schedule', api.schedule)
  mount('POST', 'compare', api.compareCart)
  mount('POST', 'late/compare', api.compareLateAdd)
  mount('POST', 'study', (input) => api.study(input))
  mount('POST', 'quick', (input) => api.quick(input))
  // Card actions cannot trigger SIS queries or writes, even with a forged body.
  for (const key of [
    'demo',
    'home',
    'handbook',
    'term',
    'early',
    'friday',
    'next',
    'teacherGroup',
    'teacherNext',
    'teacherPrev',
    'teacherAny',
    'prevItem',
    'nextItem',
    'prevPage',
    'nextPage',
    'pick0',
    'pick1',
    'pick2',
    'pick3',
    'majors',
    'major',
    'school',
    'year',
  ]) {
    mount('POST', key, () => board.act(key, api))
  }
}
