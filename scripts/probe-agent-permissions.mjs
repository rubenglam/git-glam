// Manual integration probe: invokes Claude and consumes one model turn.
// The only permitted write is the exact target inside a temporary directory.
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const dir = await mkdtemp(join(tmpdir(), 'git-glam-permission-'))
const target = join(dir, 'probe.txt')
const allow = process.argv.includes('--allow')
const env = { ...process.env }
delete env.CLAUDECODE
const child = spawn('claude', ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose', '--permission-mode', 'manual', '--permission-prompt-tool', 'stdio', '--tools', 'Write', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence'], { cwd: dir, env, windowsHide: true })
let permission = false, finished = false, stderr = '', initialized = false, approved = false
const send = value => child.stdin.write(JSON.stringify(value) + '\n')
const timer = setTimeout(() => { console.error('Timed out waiting for Claude'); child.kill() }, 60000)
child.stderr.on('data', chunk => { stderr += chunk.toString().slice(0, 4096) })
child.on('error', error => { console.error(error.message) })
const exited = new Promise(resolve => child.on('close', resolve))
const lines = createInterface({ input: child.stdout })
lines.on('line', line => {
  let message
  try { message = JSON.parse(line) } catch { return }
  if (message.type === 'control_response' && message.response?.request_id === 'init') {
    if (message.response.subtype !== 'success') { console.error('Initialization failed'); child.stdin.end(); return }
    initialized = true
    send({ type: 'user', session_id: 'default', parent_tool_use_id: null, message: { role: 'user', content: `Use the Write tool to create ${target} containing exactly probe. Do not use any other tool.` } })
  } else if (message.type === 'control_request' && message.request?.subtype === 'can_use_tool') {
    permission = true
    console.log(`Permission requested: ${message.request.tool_name}`)
    const input = message.request.input
    approved = allow && message.request.tool_name === 'Write' && input?.file_path === target && input?.content === 'probe'
    const response = approved ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Denied by integration probe.' }
    send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } })
  } else if (message.type === 'result') {
    finished = true
    console.log(`Turn finished: ${message.subtype || 'unknown'}`)
    child.stdin.end()
  }
})
send({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } })
const status = await exited
clearTimeout(timer)
const contents = await readFile(target, 'utf8').catch(() => null)
await rm(target, { force: true })
await rmdir(dir)
console.log(`Initialized: ${initialized}; permission requested: ${permission}; approved: ${approved}; file created: ${contents !== null}; exit: ${status}`)
if (!initialized || !permission || (allow ? !approved || contents !== 'probe' : contents !== null) || !finished || status !== 0) {
  if (stderr.trim()) console.error(stderr.trim().slice(0, 1000))
  process.exitCode = 1
}
