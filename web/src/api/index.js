/**
 * API 请求封装
 */
const BASE_URL = '/api'
import { getDeviceId } from '../utils/id.js'
import { fetchWithAccess } from './access.js'

export function readError(payload, status) {
  const value = payload?.error
  const requestId = value?.requestId || payload?.requestId
  let error

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    error = new Error(
      typeof value.message === 'string' && value.message ? value.message : `HTTP ${status}`,
    )
    if (typeof value.code === 'string') error.code = value.code
    error.retryable = Boolean(value.retryable)
  } else {
    error = new Error(typeof value === 'string' && value ? value : `HTTP ${status}`)
  }

  error.status = status
  if (typeof requestId === 'string' && requestId) error.requestId = requestId
  if (typeof value?.canForce === 'boolean') error.canForce = value.canForce
  if (Array.isArray(value?.signals)) error.signals = value.signals
  return error
}

/** 获取用户标识头 */
function userIdHeader() {
  return { 'X-User-Id': getDeviceId() }
}

async function request(url, options = {}) {
  const { method = 'GET', data, params, promptForAccess = true } = options

  const fetchOptions = {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...userIdHeader(),
    },
  }

  if (data) {
    fetchOptions.body = JSON.stringify(data)
  }

  // 拼接 query params
  let queryString = ''
  if (params) {
    const searchParams = new URLSearchParams()
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        searchParams.append(key, value)
      }
    })
    queryString = '?' + searchParams.toString()
  }

  try {
    const response = await fetchWithAccess(`${BASE_URL}${url}${queryString}`, fetchOptions, promptForAccess)

    if (!response.ok) {
      const err = await response.json().catch(() => ({}))
      throw readError(err, response.status)
    }

    return await response.json()
  } catch (error) {
    if (error.code !== 'ACCESS_REQUIRED') console.error('API请求失败:', url, error)
    throw error
  }
}

/* 文件上传专用：发送 FormData */
async function upload(url, formData, { force = false } = {}) {
  const query = force ? '?force=1' : ''
  const response = await fetchWithAccess(`${BASE_URL}${url}${query}`, {
    method: 'POST',
    headers: { ...userIdHeader() },  // 上传也要带用户ID
    body: formData,
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw readError(err, response.status)
  }
  return response.json()
}

// ==================== JD API ====================
export const jdApi = {
  create(rawText) {
    return request('/jd', { method: 'POST', data: { rawText } })
  },
  ocr(imageFile) {
    const formData = new FormData()
    formData.append('image', imageFile)
    return upload('/jd/ocr', formData)
  },
  getById(id) {
    return request(`/jd/${id}`)
  },
}

// ==================== 简历 API ====================
export const resumeApi = {
  create(rawText) {
    return request('/resume', { method: 'POST', data: { rawText } })
  },
  upload(file, options = {}) {
    const formData = new FormData()
    formData.append('file', file)
    return upload('/resume/upload', formData, options)
  },
  update(id, parsed) {
    return request(`/resume/${id}`, { method: 'PUT', data: { parsed } })
  },
  getById(id) {
    return request(`/resume/${id}`)
  },
}

// ==================== 补充信息 API ====================
export const supplementApi = {
  upsert(resumeId, items) {
    return request('/supplement', { method: 'POST', data: { resumeId, items } })
  },
  getByResumeId(resumeId) {
    return request(`/supplement/${resumeId}`)
  },
}

// ==================== 分析 API ====================
export const analysisApi = {
  create(jdId, resumeId, name) {
    return request('/analysis', { method: 'POST', data: { jdId, resumeId, name } })
  },
  getById(id) {
    return request(`/analysis/${id}`)
  },
  getStatus(id) {
    return request(`/analysis/${id}/status`)
  },
  reevaluateSection(id, sectionType, sectionIndex, revisedText) {
    return request(`/analysis/${id}/reevaluate-section`, {
      method: 'POST',
      data: { sectionType, sectionIndex, revisedText },
    })
  },
}

export const agentSessionApi = {
  remove(id) { return request(`/agent-sessions/${id}`, { method: 'DELETE' }) },
  list(params = {}, options = {}) { return request('/agent-sessions', { params, promptForAccess: options.promptForAccess }) },
  create(jdId, resumeId) { return request('/agent-sessions', { method: 'POST', data: { jdId, resumeId } }) },
  get(id) { return request(`/agent-sessions/${id}`) },
  summary(id) { return request(`/agent-sessions/${id}/summary`) },
  start(id) { return request(`/agent-sessions/${id}/start`, { method: 'POST' }) },
  selectTask(id, taskId) { return request(`/agent-sessions/${id}/tasks/${taskId}/select`, { method: 'POST' }) },
  answer(id, taskId, answer) { return request(`/agent-sessions/${id}/tasks/${taskId}/answers`, { method: 'POST', data: { answer } }) },
  reviewFact(id, taskId, factId, decision, fact) { return request(`/agent-sessions/${id}/tasks/${taskId}/facts/${factId}`, { method: 'PATCH', data: { decision, fact } }) },
  generate(id, taskId) { return request(`/agent-sessions/${id}/tasks/${taskId}/generate`, { method: 'POST' }) },
  retry(id, taskId) { return request(`/agent-sessions/${id}/tasks/${taskId}/retry`, { method: 'POST' }) },
  validate(id, taskId, text) { return request(`/agent-sessions/${id}/tasks/${taskId}/validate`, { method: 'POST', data: { text } }) },
  completeWithRisk(id, taskId) { return request(`/agent-sessions/${id}/tasks/${taskId}/complete-with-risk`, { method: 'POST' }) },
  decide(id, taskId, decision) { return request(`/agent-sessions/${id}/tasks/${taskId}/decision`, { method: 'POST', data: decision }) },
  returnControl(id, taskId, action, text = '') { return request(`/agent-sessions/${id}/tasks/${taskId}/return-control`, { method: 'POST', data: { action, text } }) },
  handoff(id) { return request(`/agent-sessions/${id}/handoff`) },
  workbenchCommand(id, taskId, action, data = {}) {
    return request(`/agent-sessions/${id}/tasks/${taskId}/${action}`, { method: 'POST', data })
  },
  editLocalFact(id, taskId, factId, text) {
    return request(`/agent-sessions/${id}/tasks/${taskId}/local-facts/${factId}`, { method: 'PATCH', data: { text, manual: true, correction: true } })
  },
}

// ==================== 历史记录 API ====================
export const historyApi = {
  list(params = {}, options = {}) {
    return request('/analysis', { params, promptForAccess: options.promptForAccess })
  },
  updateName(id, name) {
    return request(`/analysis/${id}/name`, { method: 'PUT', data: { name } })
  },
  remove(id) {
    return request(`/analysis/${id}`, { method: 'DELETE' })
  },
}

export default request
