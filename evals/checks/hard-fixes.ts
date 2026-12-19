import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import type { Api, Model } from '@earendil-works/pi-ai'
import type { Job } from '../../packages/agent/work.ts'
import type { Chat, Rink } from '../../packages/contracts/index.ts'
import { supplierFixture } from '../fixtures/supplier.ts'

const dir = await mkdtemp('/tmp/rinkie-hard-')
const port = createServer().listen(0, '127.0.0.1')
await once(port, 'listening')
process.env.RINKIE_PG_PORT = String((port.address() as { port: number }).port)
port.close()
await once(port, 'close')
delete process.env.DATABASE_URL
process.env.RINKIE_HOME = dir
const { localDatabase } = await import('../../packages/db/local.ts')
const stop = await localDatabase()
const { database, migrate } = await import('../../packages/db/index.ts')
const db = database()
const supplier = await supplierFixture()
process.env.RINKIE_LOCAL_MCP_URLS = supplier.url
const check = (name: string, ok: boolean, detail: unknown) => {
  console.log(ok ? 'PASS' : 'FAIL', name, JSON.stringify(detail))
  if (!ok) process.exitCode = 1
}
try {
  await migrate(db)
  const { discover } = await import('../../packages/connectors/index.ts')
  const { makeTools } = await import('../../packages/agent/tools.ts')
  const { fitHistory } = await import('../../packages/agent/checkpoints.ts')
  const caps = await discover({ kind: 'mcp', url: supplier.url })
  const rink = await db.one<Rink>(
    "insert into rinks(id,name,mark,model) values('r','Rink',1,'none') returning *",
  )
  const chat = await db.one<Chat>(
    "insert into chats(id,title,members,kind) values('c','Orders','{r}','main') returning *",
  )
  await db.all(
    `insert into connections(id,name,kind,url,grants,capabilities)
  values('wax','Wick & Wax','mcp',$1,'{"r":"write"}',$2)`,
    [supplier.url, JSON.stringify(caps)],
  )
  async function run(id: string, body: string) {
    await db.all("insert into messages(id,chat,role,body) values($1,'c','user',$2)", [id, body])
    return db.one<Job>(
      `insert into runs(id,chat,rink,origin,root,kind,lane,title,input,state,lease)
      values($1,'c','r',$1,$1,'chat',$1,'Order',$2,'running',now()+interval '1 hour') returning *`,
      [id, body],
    )
  }
  function client(job: Job, decision?: string) {
    const tools = makeTools(
      db,
      job,
      rink,
      chat,
      {
        zone: 'UTC',
        work: [],
        accounts: [caps],
        screens: [],
        machines: [],
        questions: decision ? [{ id: decision, kind: 'answer' }] : [],
      },
      async () => [],
      () => Infinity,
    )
    return async (tool: string, call: string, args: Record<string, unknown>) => {
      const result = await tools.find((t) => t.name === tool)!.execute(call, args)
      const first = result.content[0]
      assert.equal(first.type, 'text')
      return JSON.parse(first.text)
    }
  }
  const order = { account: 'wax', tool: 'place_order', args: { sku: 'CEDAR-8OZ', quantity: 200 } }
  const original = await run('original', 'Reorder Cedar')
  const a = client(original)
  const { waiting } = await a('ask', 'ask', { question: 'Place the order?' })
  assert.ok(waiting)
  await db.all("update runs set state='waiting' where id='original'")
  const answer = await run('answer', 'Yes, 200 please')
  const b = client(answer, waiting)
  assert.equal((await b('respond', 'relay', { decision: waiting, finish: false })).relayed, true)
  const placed = await b('use', 'buy', order)
  assert.equal(supplier.orders.length, 1, JSON.stringify(placed))
  await db.one(
    "update runs set state='running',lease=now()+interval '1 hour' where id='original' and state='queued' returning id",
  )
  const repeated = await a('use', 'repeat', { ...order, args: { quantity: 200, sku: 'CEDAR-8OZ' } })
  check('answer then resume', supplier.orders.length === 1 && repeated.sent === false, {
    orders: supplier.orders.length,
    repeated,
  })
  const find = { where: 'receipts', query: 'place_order' }
  const receipts = await a('find', 'lookup', find)
  check(
    'direct receipt',
    receipts.length === 1 &&
      receipts[0].outcome === 'done' &&
      receipts[0].result.tool === 'place_order' &&
      JSON.stringify(receipts[0].result).includes('CEDAR-8OZ'),
    receipts,
  )
  const before = supplier.orders.length
  const other = { ...order, args: { ...order.args, quantity: 201 } }
  const race = await Promise.all([a('use', 'race-a', other), b('use', 'race-b', other)])
  check(
    'concurrent linked writes',
    supplier.orders.length === before + 1 && race.filter((x) => x.sent === false).length === 1,
    race,
  )
  const initial = supplier.orders.length
  const independent = client(await run('independent', 'Another 200'))
  await independent('use', 'buy', order)
  await independent('use', 'buy', order)
  check(
    'independent order and replay',
    supplier.orders.length === initial + 1,
    supplier.orders.length - initial,
  )
  const { answerDecision } = await import('../../packages/agent/decisions.ts')
  // MCP discovery treats every capability as write-capable. Seed a separate
  // read-only catalog to exercise the connector read path without changing it.
  await db.all(
    `insert into connections(id,name,kind,url,grants,capabilities)
    values('catalog','Catalog','mcp',$1,'{"r":"read"}',$2)`,
    [
      supplier.url,
      JSON.stringify(
        caps.filter((c) => c.name === 'search_catalog').map((c) => ({ ...c, readOnly: true })),
      ),
    ],
  )
  const catalog = { account: 'catalog', tool: 'search_catalog', args: { query: 'Cedar' } }
  for (const send of [a, b])
    assert.equal((await send('use', 'read', catalog)).tool, 'search_catalog')
  assert.deepEqual(await a('find', 'reads', { where: 'receipts', query: 'search_catalog' }), [])
  console.log('PASS both catalog reads execute without write receipts')

  const reviewed = { ...order, args: { ...order.args, quantity: 203 }, review: true }
  const approval = await a('use', 'review', reviewed)
  assert.ok(approval.waiting)
  assert.equal((await b('use', 'pending', { ...reviewed, review: false })).sent, false)
  await db.tx((tx) => answerDecision(tx, approval.waiting, 'decline'))
  const all = await a('find', 'all', { where: 'receipts' })
  assert.equal(all.filter((x: { outcome: string }) => x.outcome === 'declined').length, 1)
  assert.equal(all.filter((x: { outcome: string }) => x.outcome === 'done').length, 3)
  console.log('PASS pending review fenced, one decline alongside three direct writes')

  const question = await a('ask', 'another', { question: 'Order more?' })
  const x = client(await run('first', 'Yes'), question.waiting)
  const y = client(await run('second', 'Yes'), question.waiting)
  const answers = await Promise.all(
    [x, y].map((send) => send('respond', 'relay', { decision: question.waiting, finish: false })),
  )
  assert.equal(answers.filter((reply) => reply.relayed).length, 1)
  assert.equal(
    answers.filter((reply) => reply.alreadyAnswered?.includes(question.waiting)).length,
    1,
  )
  const more = { ...order, args: { ...order.args, quantity: 204 } }
  const count = supplier.orders.length
  await Promise.all([x, y, a].map((send) => send('use', 'more', more)))
  assert.equal(supplier.orders.length - count, 1)
  console.log('PASS two simultaneous replies, one resolution and one order across three runs')
  const discovered = { ...catalog, account: 'wax' }
  assert.equal((await a('use', 'mcp-read', discovered)).tool, 'search_catalog')
  assert.equal((await b('use', 'mcp-read', discovered)).sent, false)
  console.log(
    'COST MCP marks catalog write-capable, one identical linked catalog refresh suppressed',
  )
  await db.all('update connections set version=version+1')
  assert.deepEqual(await a('find', 'lookup', find), [])
  console.log('PASS grant rotation hides prior results')

  const sessions = JSON.parse(
    await readFile(new URL('../sessions/automation.json', import.meta.url), 'utf8'),
  )
  const csv: string[] = sessions
    .find((s: { id: string }) => s.id === 'recall-after-compaction')
    .segments.flatMap((s: { data?: string }) => (s.data ? [s.data] : []))
  assert.equal(csv.length, 3)
  const summarize = new Error('summary requested')
  async function compacts(texts: string[]) {
    try {
      await fitHistory({
        db,
        job: original,
        model: { contextWindow: 12000, maxTokens: 1000 } as Model<Api>,
        system: '',
        current: [
          {
            role: 'user',
            content: 'Please summarize the November orders. '.repeat(180),
            timestamp: 4,
          },
        ],
        history: texts.map((content, i) => ({
          id: String(i),
          seq: String(i + 1),
          message: { role: 'user', content: [{ type: 'text', text: content }], timestamp: i },
        })),
        summarize: async () => {
          throw summarize
        },
      })
      return false
    } catch (error) {
      if (error === summarize) return true
      throw error
    }
  }
  check(
    'CSV starts compaction before dispatch',
    await compacts(csv),
    csv.map((x) => x.length),
  )
  const prose = 'The supplier will deliver the next order on Monday. '
  check(
    'same-length prose fits',
    !(await compacts(
      csv.map((x) => prose.repeat(Math.ceil(x.length / prose.length)).slice(0, x.length)),
    )),
    'no summary',
  )
} finally {
  await supplier.close()
  await db.close()
  await stop()
  await rm(dir, { recursive: true, force: true })
}
