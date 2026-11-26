// Stand-in for agy's process tree: spawns a long-lived grandchild (like an agy
// --worker) and writes its pid to the file named by PID_FILE. detached keeps it out of
// Node's kill-on-close job object, like a worker started by a non-Node parent (agy is Go).
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
  stdio: 'ignore',
  windowsHide: true,
  detached: true
})
writeFileSync(process.env.PID_FILE, String(child.pid), 'utf8')
setInterval(() => {}, 1000)
