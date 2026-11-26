import { PassThrough } from 'node:stream'
import { JsonRpcPeer } from '../../src/main/agy/jsonrpc'

function setup() {
  const toPeer = new PassThrough() // what the "agent" writes; the peer reads
  const fromPeer = new PassThrough() // what the peer writes; the "agent" reads
  const peer = new JsonRpcPeer(toPeer, fromPeer)
  const sent: any[] = []
  let buf = ''
  fromPeer.on('data', (c: Buffer) => {
    buf += c.toString('utf8')
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      sent.push(JSON.parse(buf.slice(0, i)))
      buf = buf.slice(i + 1)
    }
  })
  const send = (m: unknown) => toPeer.write(JSON.stringify(m) + '\n')
  const tick = () => new Promise((r) => setTimeout(r, 10))
  return { peer, sent, send, toPeer, tick }
}

test('request resolves on matching result', async () => {
  const { peer, sent, send, tick } = setup()
  const p = peer.request('initialize', { protocolVersion: 1 })
  await tick()
  expect(sent[0]).toMatchObject({
    jsonrpc: '2.0',
    method: 'initialize',
    params: { protocolVersion: 1 }
  })
  send({ jsonrpc: '2.0', id: sent[0].id, result: { ok: true } })
  await expect(p).resolves.toEqual({ ok: true })
})

test('request rejects on error and keeps err.code', async () => {
  const { peer, sent, send, tick } = setup()
  const p = peer.request('x')
  await tick()
  send({ jsonrpc: '2.0', id: sent[0].id, error: { code: -32601, message: 'nope' } })
  await expect(p).rejects.toMatchObject({ code: -32601, message: 'nope' })
})

test('inbound request goes to onRequest and result is written back', async () => {
  const { peer, sent, send, tick } = setup()
  peer.onRequest(async (method, params) => ({ echoed: method, params }))
  send({ jsonrpc: '2.0', id: 7, method: 'session/request_permission', params: { a: 1 } })
  await tick()
  expect(sent[0]).toEqual({
    jsonrpc: '2.0',
    id: 7,
    result: { echoed: 'session/request_permission', params: { a: 1 } }
  })
})

test('handler error is written back as -32603', async () => {
  const { peer, sent, send, tick } = setup()
  peer.onRequest(async () => {
    throw new Error('boom')
  })
  send({ jsonrpc: '2.0', id: 'abc', method: 'm' })
  await tick()
  expect(sent[0]).toEqual({ jsonrpc: '2.0', id: 'abc', error: { code: -32603, message: 'boom' } })
})

test('message split across chunks inside a UTF-8 char decodes cleanly', async () => {
  const { peer, toPeer, tick } = setup()
  const got: any[] = []
  peer.onNotification((method, params) => got.push({ method, params }))
  const bytes = Buffer.from(
    JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { text: '计划框' } }) + '\n',
    'utf8'
  )
  const ji = bytes.indexOf(Buffer.from('计', 'utf8'))
  const cut1 = ji + 1 // in the middle of 计's 3 bytes
  const cut2 = ji + 5
  toPeer.write(bytes.subarray(0, cut1))
  toPeer.write(bytes.subarray(cut1, cut2))
  toPeer.write(bytes.subarray(cut2))
  await tick()
  expect(got).toEqual([{ method: 'session/update', params: { text: '计划框' } }])
  expect(got[0].params.text).not.toContain('�')
})

test('non-JSON lines are ignored and later messages still work', async () => {
  const { peer, toPeer, send, tick } = setup()
  const got: string[] = []
  peer.onNotification((m) => got.push(m))
  toPeer.write('this is not json\n')
  toPeer.write('\n')
  send({ jsonrpc: '2.0', method: 'after' })
  await tick()
  expect(got).toEqual(['after'])
})

test('closeWithError rejects pending and future requests', async () => {
  const { peer, tick } = setup()
  const p = peer.request('hang')
  await tick()
  peer.closeWithError(new Error('agent exited'))
  await expect(p).rejects.toThrow('agent exited')
  await expect(peer.request('later')).rejects.toThrow('agent exited')
})

test('notify writes a message without id', async () => {
  const { peer, sent, tick } = setup()
  peer.notify('session/cancel', { sessionId: 's' })
  await tick()
  expect(sent[0]).toEqual({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 's' } })
})
