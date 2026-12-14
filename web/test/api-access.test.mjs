import test from 'node:test'
import assert from 'node:assert/strict'
import { watch } from 'vue'
import { accessRequested, cancelAccess, fetchWithAccess, submitAccess } from '../src/api/access.js'

const required = () => Response.json({ error: { code: 'ACCESS_REQUIRED' } }, { status: 401 })

test('background history checks return the error without opening a prompt', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => required())
  const result = await fetchWithAccess('/api/analysis', {}, false)
  assert.equal(result.status, 401)
  assert.equal(accessRequested.value, false)
})

test('one access prompt unlocks concurrent JSON and multipart requests', { timeout: 2500 }, async (t) => {
  t.after(cancelAccess)
  let authenticated = false
  let finishInitialUpload
  const originalRequests = []
  const multipart = new FormData()
  multipart.set('file', new Blob(['synthetic file']), 'sample.txt')
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/access') {
      assert.equal(options.method, 'POST')
      assert.equal(JSON.parse(options.body).code, 'synthetic access code')
      authenticated = true
      return Response.json({ ok: true })
    }
    originalRequests.push([url, options.body])
    if (!authenticated && url === '/api/resume/upload') {
      return new Promise(resolve => { finishInitialUpload = () => resolve(required()) })
    }
    return authenticated ? Response.json({ ok: true }) : required()
  })

  const prompt = new Promise(resolve => {
    const stop = watch(accessRequested, () => { stop(); resolve() })
  })
  const jsonRequest = fetchWithAccess('/api/jd', { body: '{"rawText":"synthetic"}' })
  await prompt
  assert.equal(accessRequested.value, true)
  const fileRequest = fetchWithAccess('/api/resume/upload', { body: multipart })
  await submitAccess('synthetic access code')
  finishInitialUpload()
  for (const result of await Promise.all([jsonRequest, fileRequest])) assert.equal(result.status, 200)
  assert.equal(accessRequested.value, false)
  assert.equal(originalRequests.filter(([url]) => url === '/api/jd').length, 2)
  assert.deepEqual(originalRequests.filter(([url]) => url === '/api/resume/upload').map(([, body]) => body), [multipart, multipart])
})
