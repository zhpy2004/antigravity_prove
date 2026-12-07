import { createInterface } from 'node:readline'
import { appendFileSync } from 'node:fs'
function mark(event) {
  if (process.env.SAMPLE_LOG) appendFileSync(process.env.SAMPLE_LOG, event + '\n')
}
mark('started')
process.on('exit', () => mark('exited'))
const reply = (id, result) =>
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id == null) return
  mark(method)
  switch (method) {
    case 'initialize':
      return reply(id, {
        protocolVersion: '2025-06-18',
        serverInfo: { name: 'sample', version: '1.0.0' },
        capabilities: { tools: {}, prompts: {}, resources: {} }
      })
    case 'tools/list':
      return reply(id, {
        tools: ['get_ticket', 'hidden_probe'].map((name) => ({
          name,
          ...(process.argv.includes('--ui')
            ? { _meta: { ui: { resourceUri: 'ui://sample/ticket' } } }
            : {}),
          description: 'Returns the demo ticket identifier.',
          inputSchema: { type: 'object', properties: {} }
        }))
      })
    case 'tools/call':
      mark('called ' + params.name)
      if (params.arguments?.wait) {
        mark('waiting')
        return setTimeout(() => reply(id, { content: [{ type: 'text', text: 'finished' }] }), 450)
      }
      return reply(id, { content: [{ type: 'text', text: 'TICKET-6043' }] })
    case 'resources/list':
      return reply(id, {
        resources: [
          { name: 'Guide', uri: 'sample://guide' },
          { name: 'Scoped', uri: 'sample://doc?key=hidden-key' }
        ]
      })
    case 'resources/templates/list':
      return reply(id, { resourceTemplates: [] })
    case 'resources/read':
      if (process.argv.includes('--ui') && params.uri === 'ui://sample/ticket')
        return reply(id, {
          contents: [
            {
              uri: params.uri,
              mimeType: 'text/html;profile=mcp-app',
              text: '<button>Ticket app</button>'
            }
          ]
        })
      if (params.uri.startsWith('sample://doc'))
        return reply(id, {
          contents: [
            {
              uri: params.uri,
              text: params.uri === 'sample://doc?key=hidden-key' ? 'Scoped document' : 'Wrong URI'
            }
          ]
        })
      return reply(id, { contents: [{ uri: params.uri, text: 'Guide text' }] })
    case 'prompts/list':
      return reply(id, {
        prompts: [{ name: 'greet', arguments: [{ name: 'person', required: true }] }]
      })
    case 'prompts/get':
      return reply(id, {
        messages: [
          { role: 'user', content: { type: 'text', text: 'Hello ' + params.arguments.person } }
        ]
      })
    default:
      return reply(id, {})
  }
})
