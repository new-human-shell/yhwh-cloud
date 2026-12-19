import { call, androidSync } from './bridge.mjs'
async function job() {
  let failed = false
  try {
    for (const box of (await call('boot')).boxes)
      if (box.url)
        await androidSync(box, (s) => {
          if (s.state === 'error') failed = true
        })
  } catch {
    failed = true
  } finally {
    await call('done', { failed })
  }
}
job()
