import { ref } from 'vue'

export const accessRequested = ref(false)
let activePrompt
let lastPrompt

function requestAccess() {
  if (!activePrompt) {
    let resolve
    const result = new Promise(done => { resolve = done })
    activePrompt = lastPrompt = { result, resolve }
    accessRequested.value = true
  }
  return activePrompt.result
}

function finishAccess(accepted) {
  if (!activePrompt) return
  activePrompt.resolve(accepted)
  activePrompt = undefined
  accessRequested.value = false
}

export async function fetchWithAccess(url, options, promptForAccess = true) {
  const promptAtRequest = lastPrompt
  const openPromptAtRequest = activePrompt
  const result = await fetch(url, options)
  if (result.status !== 401 || !promptForAccess) return result
  const body = await result.clone().json().catch(() => null)
  if (body?.error?.code !== 'ACCESS_REQUIRED') return result

  const sharedPrompt = lastPrompt !== promptAtRequest ? lastPrompt : openPromptAtRequest
  const accepted = await (sharedPrompt?.result ?? requestAccess())
  return accepted ? fetch(url, options) : result
}

export async function submitAccess(code) {
  const prompt = activePrompt
  const response = await fetch('/api/access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error?.message || '暂时无法验证访问码，请稍后重试。')
  }
  if (prompt === activePrompt) finishAccess(true)
}

export function cancelAccess() {
  finishAccess(false)
}
