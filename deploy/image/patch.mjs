import fs from 'node:fs'
import { createHash } from 'node:crypto'
function checked(file, hash) {
  const text = fs.readFileSync(file, 'utf8')
  if (createHash('sha256').update(text).digest('hex') !== hash) {
    throw new Error('Unreviewed upstream code in ' + file)
  }
  return text
}
const runner = checked('CommandRunner.js', '5c89934c70ee1ed7f7e776e5c21f24585a0e2d8301e920f9407d683d6b2d996a')
const dockerRunner = checked('DockerRunner.mjs', 'acd7e839a237b3ebf300b85f8732b0d4c94980e0a139734cd5b05f4d9b975807')
fs.writeFileSync('CommandRunner.js', runner.replace(
  "commandRunnerPath = './LocalCommandRunner.js'",
  "throw new Error('Local TeX disabled. Require DockerRunner.')"
))
const manager = checked('CompileManager.js', '51632668637d4eef9c36912edfb160790bb9deb37ca963613656522066dc00eb')
fs.writeFileSync('CompileManager.js', manager.replace(
  'async function doCompileWithLock(request, stats, timings) {',
  `import { makeQueue } from './queue.mjs'
const queue = makeQueue(Errors)
async function doCompileWithLock(request, stats, timings) {
  request.timeout = Math.min(60000, Number.isSafeInteger(request.timeout) && request.timeout > 0 ? request.timeout : 60000)
  request.compileGroup = 'standard'
  return queue.run(getCompileName(request.project_id, request.user_id),
    () => admittedCompile(request, stats, timings))
}
async function admittedCompile(request, stats, timings) {`
).replace(
  'async function _runSynctex(projectId, userId, command, opts) {',
  `async function _runSynctex(...args) {
  return queue.run(Symbol('synctex'), () => admittedSyncTeX(...args))
}
async function admittedSyncTeX(projectId, userId, command, opts) {`
).replace(
  'async function wordcount(projectId, userId, filename, image, request) {',
  `async function wordcount(...args) {
  return queue.run(Symbol('wordcount'), () => admittedWordcount(...args))
}
async function admittedWordcount(projectId, userId, filename, image, request) {`
).replace(
  'async function stopCompile(projectId, userId) {',
  'async function stopCompile(projectId, userId) {\n  if (queue.cancel(getCompileName(projectId, userId))) return'
))
// Every job is auto-removed. A stable name can address the previous job during Docker's
// removal window and make an immediate retry fail with HTTP 409. Keep the original
// project prefix and 32-hex suffix shape used by the upstream cleanup process.
fs.writeFileSync('DockerRunner.mjs', dockerRunner
  .replace('const fingerprint = DockerRunner._fingerprintContainer(options)',
    'const fingerprint = globalThis.crypto.randomUUID().replaceAll("-", "")')
  .replace("logger.warn({ err, containerId }, 'failed to kill container')",
    "if (err) logger.warn({ err, containerId }, 'failed to kill container')")
  .replace('Image: image,', "Image: 'ghcr.io/ayaka-notes/texlive-basic@sha256:54997398b8171e3210ba3ede09fc471db32619c24d2d94b1f09ca1bccbe4eb79',")
  .replace('bin/x86_64-linux/', "bin/${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-linux/"))
