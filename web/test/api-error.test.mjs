import test from 'node:test'
import assert from 'node:assert/strict'

import { readError } from '../src/api/index.js'

test('reads a structured API error without producing object text', () => {
  const error = readError({
    error: {
      code: 'INPUT_NOT_FOUND',
      message: '输入不存在或无权访问',
      retryable: false,
    },
  }, 404)

  assert.equal(error.message, '输入不存在或无权访问')
  assert.equal(error.code, 'INPUT_NOT_FOUND')
  assert.equal(error.retryable, false)
  assert.notEqual(error.message, '[object Object]')
})

test('keeps compatibility with string and malformed errors', () => {
  assert.equal(readError({ error: '请求失败' }, 400).message, '请求失败')
  assert.equal(readError({}, 503).message, 'HTTP 503')
})

test('keeps layout guard details on the error object', () => {
  const error = readError({
    error: {
      code: 'RESUME_LAYOUT_DISORDERED',
      message: '检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本',
      retryable: false,
      canForce: true,
      signals: ['content_before_first_heading', 'adjacent_headings'],
    },
  }, 422)

  assert.equal(error.code, 'RESUME_LAYOUT_DISORDERED')
  assert.equal(error.canForce, true)
  assert.deepEqual(error.signals, ['content_before_first_heading', 'adjacent_headings'])
})
