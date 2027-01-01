// Only explicit scs-live may use HTTP. MSR checks are local and offline.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)))
const expectedProject = '01076cc45f1f68c2f8c23c225a22c5a9693787953474dd0eea44ee9cfc0f63fa'
const task = 'plans/DGB-dgx-governance-bootstrap/PLAN.md'

function git(args, input, env = process.env) {
  return execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd: root, input, encoding: 'utf8', stdio: 'pipe', windowsHide: true,
    env: { ...env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' }
  })
}

function read(relative) {
  const path = join(root, relative)
  if (!lstatSync(path).isFile() || realpathSync(path) !== path) throw Error()
  return readFileSync(path)
}

function navigation() {
  const links = ['docs/PROJECT.md', 'docs/CONSTITUTION.md', task]
  return [...links, '.github/workflows/dgb.yml'].every(path => read(path).length > 0) &&
    ['README.md', 'AGENTS.md'].every(entry => {
      const markdown = read(entry).toString('utf8')
      return links.every(path => markdown.includes('](' + path + ')'))
    })
}

// A forced add or a later change to .gitignore must not bypass the path check.
function allowed(paths) {
  return !paths.some(path => path.split('/').some(part =>
    (!/\.md$/i.test(part) && /credential|secret|(?:^|[-_.])token(?:[.~]|$)/i.test(part)) ||
    /\.(env|pem|key|pfx|p12|ppk|jks)/i.test(part) ||
    /^\.(ssh|aws|docker)$/i.test(part) ||
    /^(id_rsa|id_ed25519|id_ecdsa|id_dsa|\.gitconfig|\.git-credentials|\.netrc|\.npmrc|\.pypirc)/i.test(part)))
}

function tracking(index, committed) {
  return {
    index: index.includes('docs/PROJECT.md') && allowed(index),
    committed: committed.includes('docs/PROJECT.md') && allowed(committed)
  }
}

// Exercise the same synthetic names against Git rules and both tracking checks.
const safe = ['README.md', 'docs/PROJECT.md', 'scripts/verify.mjs', 'docs/secrets.md',
  'docs/credentials.md', 'docs/secret-management.md', 'docs/token.md', 'docs/token-guide.md']
const blocked = ['.env', '.env.local', 'conf/.env.prod.bak', 'test/.ENV~', 'backup.env.old',
  '.ssh/id_rsa', 'keys/demo.pem', 'config/credentials.json', 'secrets.json', 'demo.key',
  ...['keys/id_ecdsa', 'keys/id_dsa', 'keys/id_ecdsa_sk', 'keys/dummy.ppk', 'keys/dummy.jks',
    'secret.json', 'credential.json', '.gitconfig', 'token.txt']
    .flatMap(path => ['', '.bak', '.old', '~'].map(suffix => path + suffix))]

function pathCases() {
  return blocked.every(path => {
    const unsafe = [...safe, path]
    const staged = tracking(unsafe, safe)
    const tracked = tracking(safe, unsafe)
    return !staged.index && staged.committed && tracked.index && !tracked.committed
  })
}

function ignoreRules() {
  const probes = [...blocked, ...safe]
  const fields = git(['check-ignore', '-z', '--stdin', '--no-index', '-v', '--non-matching'],
    probes.join('\0') + '\0').split('\0')
  return fields.length === 4 * probes.length + 1 && probes.every((path, index) => {
    const [source, , pattern, name] = fields.slice(index * 4, index * 4 + 4)
    if (path !== name) return false
    if (index < blocked.length) return source === '.gitignore' && !pattern.startsWith('!')
    return !pattern || pattern.startsWith('!')
  })
}

function verify(scenario) {
  if (realpathSync(git(['rev-parse', '--show-toplevel']).trim()) !== root) throw Error()
  const head = git(['rev-parse', '--verify', 'HEAD']).trim()
  // Names only, NUL-delimited. Never print paths or read the contents of flagged files.
  const index = git(['ls-files', '--cached', '-z']).split('\0').filter(Boolean)
  const committed = git(['ls-tree', '-r', '--name-only', '-z', head]).split('\0').filter(Boolean)
  const projectSha256 = createHash('sha256').update(read('docs/PROJECT.md')).digest('hex')
  const checks = {
    project: projectSha256 === expectedProject,
    navigation: navigation(),
    ignoreRules: ignoreRules(),
    ...tracking(index, committed),
    pathCases: pathCases(),
    // Deliberately inject a forbidden path into a synthetic list, never the Git index.
    fixture: allowed(scenario === 'success' ? ['docs/PROJECT.md'] : ['docs/PROJECT.md', 'lab/.env.local'])
  }
  const ok = Object.values(checks).every(Boolean)
  return { scenario, head, projectSha256, checks, ok, exitCode: ok ? 0 : 1 }
}

function dgb(scenario) {
  if (process.argv.length !== 3 || !['success', 'failure'].includes(scenario)) {
    return { ok: false, exitCode: 2, error: 'expected success or failure' }
  }
  try {
    return verify(scenario)
  } catch {
    return { ok: false, exitCode: 2, error: 'cannot verify local Git tree or required files' }
  }
}

async function service(workId, mode) {
  const started = performance.now()
  const report = {
    workId, mode, head: null, startedAt: new Date().toISOString(),
    physicalInstanceVerified: false
  }
  try {
    // No service configuration or credentials are needed to identify this checkout.
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_ALLOW_PROTOCOL: 'none' }
    const revision = git(['rev-parse', '--show-toplevel', '--verify', 'HEAD'], undefined, env)
    const [top, head] = revision.trimEnd().split(/\r?\n/)
    if (realpathSync(top) !== root || !/^[a-f0-9]{40}$/.test(head)) throw Error()
    report.head = head
    if (process.argv.length !== 3) {
      Object.assign(report, { ok: false, exitCode: 2, error: 'unexpected_arguments' })
    } else if (workId === 'MSR') {
      const { run } = await import('./msr-offline.mjs')
      Object.assign(report, run(read))
    } else {
      const { run } = mode === 'offline' ? await import('./scs-offline.mjs') : await import('./scs.mjs')
      Object.assign(report, await run())
    }
  } catch {
    Object.assign(report, { ok: false, exitCode: 2, error: 'verification_failed' })
  }
  return { ...report, elapsedMs: Math.round(performance.now() - started) }
}

const command = process.argv[2]
const result = ['scs-offline', 'scs-live', 'msr-offline'].includes(command)
  ? await service(command.slice(0, 3).toUpperCase(), command.slice(4))
  : { workId: 'DGB', mode: 'offline', ...dgb(command) }
console.log(JSON.stringify(result))
process.exitCode = result.exitCode
