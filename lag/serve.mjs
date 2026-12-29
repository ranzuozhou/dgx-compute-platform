import { X509Certificate } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { lanBinding, startGateway } from './gateway.mjs'
import { openRegistry } from './registry.mjs'

function check(condition) {
  if (!condition) throw new Error('Invalid LAG runtime')
}

export function parseConfig(text) {
  const config = JSON.parse(text)
  // Five scalar fields, none containing colons. Reject duplicate names too.
  check(config && Object.keys(config).length === 5 && text.split(':').length === 6)
  check(config.upstreamPort === 8000 && config.model === 'nemotron-3-super')
  return { ...lanBinding(config), upstreamPort: config.upstreamPort, model: config.model }
}

// The DGX launcher requires verifiable POSIX ownership and a private directory.
// Public certificate and configuration files may be readable, never writable, by others.
function runtimeFiles(directory) {
  check(isAbsolute(directory) && realpathSync(directory) === resolve(directory))
  const uid = process.getuid?.()
  const root = lstatSync(directory)
  check(root.isDirectory() && root.uid === uid && !(root.mode & 0o077))
  function file(name, confidential = false) {
    const path = join(directory, name)
    const stat = lstatSync(path)
    check(stat.isFile() && stat.nlink === 1 && stat.uid === uid && stat.size > 0)
    check(!(stat.mode & (confidential ? 0o077 : 0o022)))
    return path
  }
  const config = parseConfig(readFileSync(file('config.json'), 'utf8'))
  const cert = readFileSync(file('tls.crt'))
  const leaf = new X509Certificate(cert)
  const now = Date.now()
  check(Date.parse(leaf.validFrom) <= now && now < Date.parse(leaf.validTo) && leaf.checkIP(config.host))
  return { config, cert, key: readFileSync(file('tls.key', true)), database: file('registry.sqlite', true) }
}

export async function serve(directory) {
  const { config, cert, key, database } = runtimeFiles(directory)
  const registry = openRegistry(database)
  let gateway
  try {
    gateway = await startGateway({ ...config, cert, key, registry })
  } catch (error) {
    registry.close()
    throw error
  }

  let stopping = false
  async function stop() {
    if (stopping) return
    stopping = true
    try {
      await gateway.close()
    } finally {
      registry.close()
    }
  }
  return stop
}

function failed() {
  process.exitCode = 1
  console.error('LAG operation failed')
}

if (import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  try {
    check(process.argv.length === 3)
    const stop = await serve(process.argv[2])
    const shutdown = () => stop().catch(failed)
    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
    console.log('LAG ready')
  } catch {
    failed()
  }
}
