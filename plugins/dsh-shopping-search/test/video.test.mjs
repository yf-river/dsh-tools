import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBvid, compactTranscript } from '../lib/video.mjs'

test('parseBvid accepts BV ids, full URLs and ignores non-video links', () => {
  assert.equal(parseBvid('BV1pXJq6cEVk'), 'BV1pXJq6cEVk')
  assert.equal(parseBvid('https://www.bilibili.com/video/BV1pXJq6cEVk?p=1'), 'BV1pXJq6cEVk')
  assert.equal(parseBvid('https://example.com/watch'), null)
  assert.equal(parseBvid(''), null)
})

test('compactTranscript keeps every timestamped line when over budget', () => {
  const lines = Array.from({ length: 20 }, (_, i) => `[00:${String(i).padStart(2, '0')}:00 - 00:${String(i + 1).padStart(2, '0')}:00] ${'显卡'.repeat(30)}`)
  const text = lines.join('\n')
  const compact = compactTranscript(text, { maxChars: 1000 })
  assert.equal(compact.split('\n').length, 20)
  assert.match(compact, /节选/)
  assert.equal(compactTranscript('short text', { maxChars: 1000 }), 'short text')
})
