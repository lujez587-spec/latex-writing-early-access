// Run on stdin inside the pinned web application via tests/project.sh.
// Only create synthetic records in a disposable VM. Never send an activation email.
import { randomBytes, randomUUID } from 'node:crypto'
import { db } from './app/src/infrastructure/mongodb.mjs'
import Registration from './app/src/Features/User/UserRegistrationHandler.mjs'
import Creator from './app/src/Features/Project/ProjectCreationHandler.mjs'
import Compiler from './app/src/Features/Compile/CompileManager.mjs'

const name = 'PaperHarbor local manuscript'
try {
  let paper = await db.projects.findOne({ name })
  if (!paper) {
    if (process.env.EXPECT_RESTORE === '1') throw new Error('Missing restored test project')
    const user = await Registration.promises.registerNewUser({
      email: 'local-lab-' + randomBytes(7).toString('hex') + '@example.org',
      password: randomBytes(24).toString('hex') + 'Ua#1',
      analyticsId: randomUUID(), first_name: 'Test', last_name: 'Author',
    })
    await Creator.promises.createProjectFromSnippet(user._id.toString(), name, [
      '\\documentclass{article}', '\\begin{document}', 'A local manuscript.',
      '\\[ E = mc^2 \\]', '\\end{document}',
    ])
    paper = await db.projects.findOne({ name })
  }
  const user = await db.users.findOne({ _id: paper.owner_ref })
  if (!/^local-lab-[0-9a-f]+@example\.org$/.test(user?.email)) throw new Error('Unexpected owner')
  const id = paper._id.toString()
  // Force a new output from the restored source, even if the old PDF survived.
  const result = await Compiler.promises.compile(id, user._id.toString(), { syncType: 'full', draft: false })
  if (result.status !== 'success' || !result.outputFiles?.some(file => file.path === 'output.pdf')) {
    throw new Error('Test PDF failed: ' + result.status)
  }
  console.log('LAB_PDF', id, user._id.toString(), result.buildId)
  process.exit(0)
} catch (error) {
  console.error(error.stack)
  process.exit(1)
}
