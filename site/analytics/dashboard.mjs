import { execFile } from 'node:child_process'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { devNull } from 'node:os'
import { dirname, extname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { renderDashboard, reportPeriod, reportQuery } from './dashboard-core.mjs'

const run = promisify(execFile)
const usage = '用法：node analytics/dashboard.mjs --out /绝对路径/报表.html [--test]'
const siteDir = fileURLToPath(new URL('../', import.meta.url))
const databases = { events: 'paperharbor-events', list: 'paperharbor-waitlist' }

function parseArgs(args) {
  let outfile
  let cohort = 'live'
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '--test' && cohort === 'live') {
      cohort = 'test'
    } else if (arg === '--out' && !outfile) {
      outfile = args[++i]
      if (!outfile || !isAbsolute(outfile) || extname(outfile).toLowerCase() !== '.html') throw new Error(usage)
    } else {
      throw new Error(usage)
    }
  }
  if (!outfile) throw new Error(usage)
  return { outfile, cohort }
}

function wranglerCommand() {
  const override = process.env.WRANGLER_BIN
  if (!override) return ['npx', ['--yes', 'wrangler@4.173.1']]
  if (!isAbsolute(override)) throw new Error('WRANGLER_BIN 须使用绝对路径。')
  return override.endsWith('.js') ? [process.execPath, [override]] : [override, []]
}

async function fetchRows(database, cohort, period, [command, prefix]) {
  // Leading SQL line comments look like a second CLI option to Wrangler.
  const sql = (await reportQuery(database, cohort, period)).replace(/^(?:\s*--[^\n]*\n)+/, '').trimStart()
  const args = [
    ...prefix, 'd1', 'execute', databases[database], '--remote', '--json',
    '--env-file', devNull, '--command', sql,
  ]
  try {
    const { stdout } = await run(command, args, {
      cwd: siteDir,
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
      maxBuffer: 4 * 1024 * 1024,
      timeout: 120_000,
    })
    const result = JSON.parse(stdout)
    if (!Array.isArray(result) || result.length !== 1 || result[0]?.success !== true ||
        !Array.isArray(result[0].results)) throw new Error('Invalid response')
    return result[0].results
  } catch {
    throw new Error(`无法读取 ${databases[database]} 的汇总。请检查 Wrangler 登录、D1 读取权限和报表表结构。`)
  }
}

async function saveDashboard(outfile, html) {
  const scratch = await mkdtemp(join(dirname(outfile), '.paperharbor-report-'))
  try {
    const file = join(scratch, 'report.html')
    await writeFile(file, html, { encoding: 'utf8', mode: 0o600 })
    await rename(file, outfile)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage)
    return
  }
  const { outfile, cohort } = parseArgs(args)
  const command = wranglerCommand()
  const period = reportPeriod()
  const [eventRows, listRows] = await Promise.all([
    fetchRows('events', cohort, period, command),
    fetchRows('list', cohort, period, command),
  ])
  const html = renderDashboard({ cohort, period, eventRows, listRows })
  try {
    await saveDashboard(outfile, html)
  } catch {
    throw new Error('无法写入报表。请确认输出目录已存在并可写入。')
  }
  console.log('PaperHarbor 私有报表已生成。')
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
