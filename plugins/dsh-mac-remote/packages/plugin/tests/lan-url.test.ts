import { describe, expect, it } from 'vitest'
import { formatLanConnectionUrl, parseLanConnectionUrl, type LanConnectionAddress } from '../src/lan-url.js'

const address: LanConnectionAddress = { host: '192.168.1.20', port: 59090, accessToken: 'lan-test-token-1234567890' }
const identityFingerprint = '0123456789abcdef'.repeat(4)
const url = (authority: string, fragment = `token=${address.accessToken}`) => `http://${authority}/#${fragment}`

// These tests protect the credential import boundary, not presentation details.
describe('LAN connection URL credential boundary', () => {
  it('roundtrips canonical IPv4/IPv6 addresses and preserves encoded token bytes', () => {
    const scenarios: Array<{ name: string; value: LanConnectionAddress }> = [
      { name: 'IPv4', value: address },
      { name: 'IPv6 compressed', value: { ...address, host: '2001:db8::1234', port: 65535 } },
      { name: 'IPv6 loopback', value: { ...address, host: '::1', port: 1 } },
      { name: 'IPv6 no compression', value: { ...address, host: '1:2:3:4:5:6:7:8' } },
      { name: 'IPv6 mapped', value: { ...address, host: '::ffff:c000:280' } },
      { name: 'encoding and padding', value: { ...address, accessToken: '  1234567890123456 +&=#?/%:中文😀  ' } },
      { name: 'URI unescaped characters', value: { ...address, accessToken: "1234567890123456-_.!~*'()" } },
      { name: 'identity fingerprint anchor', value: { ...address, identityFingerprint } },
    ]
    for (const { name, value } of scenarios) {
      const encoded = formatLanConnectionUrl(value)
      expect.soft(parseLanConnectionUrl(encoded), name).toEqual(value)
      const parsed = new URL(encoded)
      expect.soft(parsed.search, name).toBe('')
      expect.soft(parsed.pathname, name).toBe('/')
      const anchor = value.identityFingerprint === undefined ? '' : `&fingerprint=${value.identityFingerprint}`
      expect.soft(parsed.hash, name).toBe(`#token=${encodeURIComponent(value.accessToken)}${anchor}`)
    }
    expect(formatLanConnectionUrl(address)).toBe('http://192.168.1.20:59090/#token=lan-test-token-1234567890')
    expect(formatLanConnectionUrl({ ...address, host: '::1' })).toBe('http://[::1]:59090/#token=lan-test-token-1234567890')
    expect(formatLanConnectionUrl({ ...address, identityFingerprint }))
      .toBe(`http://192.168.1.20:59090/#token=lan-test-token-1234567890&fingerprint=${identityFingerprint}`)
  })

  it('handles default port 80 explicitly and after browser URL normalization', () => {
    for (const host of ['127.0.0.1', '::1']) {
      const value = { ...address, host, port: 80 }
      const encoded = formatLanConnectionUrl(value)
      expect.soft(encoded).toContain(':80/')
      expect.soft(parseLanConnectionUrl(encoded)).toEqual(value)
      const normalized = new URL(encoded).href
      expect.soft(normalized).not.toContain(':80/')
      expect.soft(parseLanConnectionUrl(normalized)).toEqual(value)
    }
  })

  it('rejects DNS, wildcard and noncanonical IP spellings before normalization', () => {
    const hosts = [
      'localhost', 'example.com', '', '0.0.0.0', '::', '[::1]', '127.1', '2130706433',
      '0177.0.0.1', '127.00.0.1', '0x7f.0.0.1', '256.1.2.3', '1.2.3.4.',
      '::FFFF:c000:280', '2001:0db8::1', '0:0:0:0:0:0:0:1', '1:2:3:4:5:6:7',
      '1:2:3:4:5:6:7:8:9', '2001:db8:::1', 'fe80::1%eth0', '::ffff:192.0.2.128',
      ' 127.0.0.1', '127.0.0.1 ', '127.0.0.1@evil.com', '127.0.0.1/path',
    ]
    for (const host of hosts) {
      expect.soft(() => formatLanConnectionUrl({ ...address, host }), `format ${host}`).toThrow()
      const authority = host.includes(':') ? `[${host}]:59090` : `${host}:59090`
      expect.soft(() => parseLanConnectionUrl(url(authority)), `parse ${host}`).toThrow()
    }
  })

  it('rejects URL authority, scheme, path, query and fragment ambiguities', () => {
    const token = address.accessToken
    const cases = [
      `https://127.0.0.1:59090/#token=${token}`, `ws://127.0.0.1:59090/#token=${token}`,
      `HTTP://127.0.0.1:59090/#token=${token}`, `//127.0.0.1:59090/#token=${token}`,
      url('user@127.0.0.1:59090'), url('user:password@127.0.0.1:59090'), url('@127.0.0.1:59090'),
      url('127.0.0.1:'), url('127.0.0.1:0'), url('127.0.0.1:65536'), url('127.0.0.1:080'),
      url('127.0.0.1:+80'), url('127.0.0.1:1.5'), url('127.0.0.1:1e2'),
      `http://127.0.0.1:59090#token=${token}`, `http://127.0.0.1:59090/path#token=${token}`,
      `http://127.0.0.1:59090/./#token=${token}`, `http://127.0.0.1:59090/a/../#token=${token}`,
      `http://127.0.0.1:59090/?#token=${token}`, `http://127.0.0.1:59090/?token=${token}`,
      url('127.0.0.1:59090', `token=${token}&token=${token}`),
      url('127.0.0.1:59090', `token=${token}&extra=value`),
      url('127.0.0.1:59090', `extra=value&token=${token}`),
      url('127.0.0.1:59090', `token=${token}&`), url('127.0.0.1:59090', `token=${token}#extra`),
      url('127.0.0.1:59090', `Token=${token}`), url('127.0.0.1:59090', `token=${token}%`),
      url('127.0.0.1:59090', `token=${token}%FF`), url('127.0.0.1:59090', `token=${token}+value`),
      url('127.0.0.1:59090', `token=${token}%2f`), url('127.0.0.1:59090', `token=%6Can-test-token-1234567890`),
      url('127.0.0.1:59090', `fingerprint=${identityFingerprint}&token=${token}`),
      url('127.0.0.1:59090', `token=${token}&fingerprint=${identityFingerprint.toUpperCase()}`),
      url('127.0.0.1:59090', `token=${token}&fingerprint=${identityFingerprint.slice(1)}`),
      url('127.0.0.1:59090', `token=${token}&fingerprint=${identityFingerprint}0`),
      url('127.0.0.1:59090', `token=${token}&fingerprint=${'g'.repeat(64)}`),
      url('127.0.0.1:59090', `token=${token}&fingerprint=`),
      url('127.0.0.1:59090', `token=${token}&fingerprint=${identityFingerprint}&`),
      url('127.0.0.1:59090', `token=${token}&fingerprint=${identityFingerprint}&fingerprint=${identityFingerprint}`),
      ` ${formatLanConnectionUrl(address)}`, `${formatLanConnectionUrl(address)} `,
      `http://127.0.0.1:59090\\/#token=${token}`, `http://%31%32%37.0.0.1:59090/#token=${token}`,
      'http://127.0.0.1:59090/', 'http://127.0.0.1:59090/#',
    ]
    for (const [index, input] of cases.entries()) {
      expect.soft(() => parseLanConnectionUrl(input), `invalid URL scenario ${index}`).toThrow()
    }
  })

  it('enforces token strength, controls, bounded sizes and valid Unicode without leaking input', () => {
    const badTokens = [
      '', 'short-secret', ' '.repeat(16), ' 123456789012345 ',
      ...['\0', '\n', '\r', '\t', '\u007f', '\u0085'].map(control => `${address.accessToken}${control}`),
      'x'.repeat(1025),
    ]
    for (const [index, accessToken] of badTokens.entries()) {
      for (const operation of [
        () => formatLanConnectionUrl({ ...address, accessToken }),
        () => parseLanConnectionUrl(url('127.0.0.1:59090', `token=${encodeURIComponent(accessToken)}`)),
      ]) {
        expect.soft(operation, `token scenario ${index}`).toThrow()
      }
      try { formatLanConnectionUrl({ ...address, accessToken }) } catch (error) {
        expect.soft(error, `safe error ${index}`).toBeInstanceOf(Error)
        expect.soft((error as Error).message).toBe('Invalid LAN connection URL.')
        expect.soft((error as Error).cause).toBeUndefined()
      }
    }
    for (const control of ['\0', '\n', '\r', '\t', '\u007f', '\u0085']) {
      expect.soft(() => parseLanConnectionUrl(`${formatLanConnectionUrl(address)}${control}`)).toThrow('Invalid LAN connection URL.')
    }
    expect(() => parseLanConnectionUrl('x'.repeat(16_385))).toThrow('Invalid LAN connection URL.')
    for (const accessToken of ['x'.repeat(16), 'x'.repeat(1024), '中'.repeat(1024)]) {
      const value = { ...address, accessToken }
      expect.soft(parseLanConnectionUrl(formatLanConnectionUrl(value))).toEqual(value)
    }
    expect(() => formatLanConnectionUrl({ ...address, accessToken: `${address.accessToken}\ud800` })).toThrow('Invalid LAN connection URL.')
  })

  it('rejects invalid runtime value types and numeric ports with fixed safe errors', () => {
    for (const port of [0, -1, 65536, 1.5, NaN, Infinity, '80', undefined]) {
      expect.soft(() => formatLanConnectionUrl({ ...address, port } as LanConnectionAddress)).toThrow('Invalid LAN connection URL.')
    }
    for (const value of [null, undefined, 42, {}, []]) {
      expect.soft(() => formatLanConnectionUrl(value as LanConnectionAddress)).toThrow('Invalid LAN connection URL.')
      expect.soft(() => parseLanConnectionUrl(value as string)).toThrow('Invalid LAN connection URL.')
    }
    for (const badge of ['A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 'zz'.repeat(32), '', 42]) {
      expect.soft(() => formatLanConnectionUrl({ ...address, identityFingerprint: badge } as unknown as LanConnectionAddress),
        `fingerprint ${String(badge)}`).toThrow('Invalid LAN connection URL.')
    }
  })
})
