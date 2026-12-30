// Windows, Compose v2 and Git sh. No daemon, host mounts, sockets or service requests.
import { spawnSync } from 'node:child_process'
import { isDeepStrictEqual as same } from 'node:util'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const project = 'dgx-compute-platform'
const model = '/data/models/nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-NVFP4/4f0cf9daaeb7a4d5e23f80a00e7ed15f0e03caf6'
const parser = '/opt/nemotron/super_v3_reasoning_parser.py'
const runtime = '/msr-offline/runtime'
const probe = '/usr/local/bin/vllm-healthcheck'
const home = fileURLToPath(new URL('../.msr-empty-home', import.meta.url))
const gitSh = process.platform === 'win32' && process.env.ProgramFiles && join(process.env.ProgramFiles, 'Git/usr/bin/sh.exe')
const env = {
  PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home,
  DOCKER_CONFIG: home, DOCKER_HOST: 'npipe:////./pipe/msr-no-daemon',
  COMPOSE_DISABLE_ENV_FILE: '1', COMPOSE_CONVERT_WINDOWS_PATHS: '0'
}

function config(input, withRuntime) {
  const args = ['--profile', '*', '-f', '-', 'config', '--format', 'json', '--no-path-resolution', '--no-env-resolution']
  const options = {
    input, encoding: 'utf8', windowsHide: true, timeout: 15000,
    env: withRuntime ? { ...env, DCP_RUNTIME_DIR: runtime } : env
  }
  const result = spawnSync('docker-compose', args, options)
  return result.error?.code === 'ENOENT' ? spawnSync('docker', ['compose', ...args], options) : result
}

// Compare the rendered contract, including the complete argv and environment.
function valid(doc) {
  const s = doc.services?.vllm
  if (!same(Object.keys(doc).sort(), ['name', 'networks', 'services']) ||
      doc.name !== project || !s || !same(Object.keys(doc.services), ['vllm']) ||
      !same(doc.networks, { default: { name: project + '_default', ipam: {} } })) return false
  const { deploy, volumes, shm_size, ...settings } = s
  const binds = [
    [model, '/models/nemotron', true], [parser, parser, true],
    ['./healthcheck.sh', probe, true], [runtime + '/tmp', '/tmp', false]
  ]
  const devices = [{ driver: 'nvidia', capabilities: ['gpu'], count: -1 }]
  return Number(shm_size) === 16 * 1024 ** 3 &&
    same(deploy, { resources: { reservations: { devices } }, placement: {} }) &&
    volumes.length === binds.length && binds.every(([source, target, ro]) =>
      same(volumes.find(v => v.target === target), {
        type: 'bind', source, target, bind: {}, ...(ro ? { read_only: true } : {})
      })) &&
    same(settings, {
      image: 'nvcr.io/nvidia/vllm@sha256:447995cbb57e6c7cf792cab95e9852e5f62b5fb6d2f39e030fa4eda9a54eadb4',
      platform: 'linux/arm64', pull_policy: 'never', user: '10001:10001', ipc: 'private',
      restart: 'unless-stopped', entrypoint: null, networks: { default: null },
      ports: [{ mode: 'ingress', host_ip: '127.0.0.1', target: 8000, published: '8000', protocol: 'tcp' }],
      healthcheck: { test: ['CMD', '/bin/sh', probe], interval: '30s', timeout: '5s', retries: 3, start_period: '20m0s' },
      environment: {
        HOME: '/tmp', USER: 'vllm', LOGNAME: 'vllm', LLM_MODEL_ID: '/models/nemotron',
        VLLM_SERVED_MODEL_NAME: 'nemotron-3-super', VLLM_PORT: '8000', VLLM_USE_FLASHINFER_MOE_FP4: '0',
        VLLM_NVFP4_GEMM_BACKEND: 'marlin', VLLM_FLASHINFER_ALLREDUCE_BACKEND: 'trtllm',
        TRITON_CACHE_DIR: '/tmp/.triton', TORCHINDUCTOR_CACHE_DIR: '/tmp/.torchinductor',
        XDG_CACHE_HOME: '/tmp/.cache', HF_HOME: '/tmp/hf'
      },
      command: ('vllm serve /models/nemotron --served-model-name nemotron-3-super --tensor-parallel-size 1 ' +
        '--kv-cache-dtype fp8 --mamba-ssm-cache-dtype float32 --gpu-memory-utilization 0.85 ' +
        '--max-num-seqs 4 --max-model-len 131072 --attention-backend TRITON_ATTN ' +
        `--reasoning-parser super_v3 --reasoning-parser-plugin ${parser} --tool-call-parser qwen3_coder ` +
        '--port 8000 --trust-remote-code --async-scheduling --enable-chunked-prefill --enable-auto-tool-choice').split(' ')
    })
}

// No external binaries on the probe's PATH. Only synthetic shell functions can answer.
function health(script, client, status, failure = 0) {
  const url = 'http://127.0.0.1:8000/health'
  const wget = `wget() {
    [ "$*" = "--no-config --no-proxy --tries=1 --timeout=4 --max-redirect=0 --server-response --output-document=/dev/null ${url}" ] || return 2
    echo "  HTTP/1.1 $status Synthetic" >&2
    return "$failure"
  }`
  const stub = {
    curl: `curl() {
      [ "$*" = "-q --noproxy * --silent --max-time 4 --output /dev/null --write-out %{http_code} ${url}" ] || return 2
      echo "$status"
      return "$failure"
    }`,
    wget: wget + '\ntimeout() { [ "$1" = 4 ] || return 1; shift; "$@"; }',
    noTimeout: wget, noClient: ''
  }[client]
  const input = `PATH=/msr-no-tools\nstatus=${status}\nfailure=${failure}\n${stub}\n${script}`
  const shell = gitSh && existsSync(gitSh) ? gitSh : 'sh'
  const result = spawnSync(shell, ['-s'], { env, input, encoding: 'utf8', windowsHide: true, timeout: 5000 })
  const success = ['curl', 'wget'].includes(client) && status === 200 && !failure
  return result.status === (success ? 0 : 1)
}

export function run(read) {
  const source = read('deploy/compose.yaml').toString('utf8')
  const script = read('deploy/healthcheck.sh').toString('utf8')
  if (existsSync(home) || /\r/.test(source + script) || !script.startsWith('#!/bin/sh\n') ||
      /^\s*(?:include|extends|env_file|secrets|configs|build)\s*:/m.test(source)) throw Error()
  // Compose drops unused volumes. This file has exactly two unindented declarations.
  const top = source.split('\n').filter(line => /^[^\s#]/.test(line))
  if (!same(top, [`name: ${project}`, 'services:'])) return { ok: false, exitCode: 1, checks: { contract: false } }
  const rendered = config(source, true)
  if (rendered.status !== 0) return { ok: false, exitCode: 2, error: 'compose_config_failed' }
  const doc = JSON.parse(rendered.stdout)
  const missing = config(source, false)
  if (!valid(doc)) return { ok: false, exitCode: 1, checks: { contract: false } }
  const checks = {
    contract: true,
    missingRuntime: missing.status === 1 && missing.stderr.includes('DCP_RUNTIME_DIR'),
    curl: health(script, 'curl', 200) && health(script, 'curl', 302) && health(script, 'curl', 200, 28),
    wget: health(script, 'wget', 200) && health(script, 'wget', 204) && health(script, 'wget', 200, 4),
    missingTools: health(script, 'noTimeout', 200) && health(script, 'noClient', 200)
  }
  for (const [name, change] of Object.entries({
    missingServe: s => { s.command.splice(0, 2) },
    multipleReplicas: s => { s.deploy.replicas = 2 },
    externalNetwork: (_, copy) => { copy.networks.default.external = true },
    floatingImage: s => { s.image = 'synthetic:latest' },
    publicPort: s => { s.ports[0].host_ip = '0.0.0.0' },
    writableModel: s => { s.volumes.find(v => v.target === '/models/nemotron').read_only = false },
    oldRuntime: s => { s.volumes.find(v => v.target === '/tmp').source = '/synthetic/legacy/tmp' },
    privileged: s => { s.privileged = true }
  })) {
    const copy = structuredClone(doc)
    change(copy.services.vllm, copy)
    checks[name] = !valid(copy)
  }
  const ok = Object.values(checks).every(Boolean)
  return { ok, exitCode: ok ? 0 : 1, checks }
}
