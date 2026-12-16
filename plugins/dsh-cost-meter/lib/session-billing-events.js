export const DS_BOT_USAGE_EVENT = 'cost-meter/ds-bot-usage'

// A v4 file stores the cut in the log. The persistence API can supply it directly.
export function isSealedVolumeHeader(header) {
  return header?.isSeeded === false
    && typeof header?.parentSession === 'string' && header.parentSession.length > 0
    && header.origin !== 'subagent'
}

export function sessionBillingHeader(id, header, inheritedEventCount) {
  const marker = { type: 'session', id, createdAt: header?.createdAt }
  if (typeof header?.isSeeded === 'boolean') marker.isSeeded = header.isSeeded
  if (typeof header?.origin === 'string' && header.origin.length > 0) marker.origin = header.origin
  if (typeof header?.parentSession === 'string' && header.parentSession) marker.parentSession = header.parentSession
  if (Number.isSafeInteger(header?.seedLength) && header.seedLength >= 0) marker.seedLength = header.seedLength
  const sealedVolume = isSealedVolumeHeader(marker)
  if (Number.isSafeInteger(inheritedEventCount) && (inheritedEventCount > 0 || inheritedEventCount === 0 && marker.isSeeded !== undefined && !sealedVolume)) {
    marker.seedLength = inheritedEventCount
  }
  return marker
}

export function inheritedPrefixLength(header, records) {
  const sealedVolume = isSealedVolumeHeader(header)
  if (Number.isSafeInteger(header?.seedLength) && header.seedLength >= 0 && !(sealedVolume && header.seedLength === 0)) return header.seedLength
  if (header?.isSeeded === false) {
    // Sealed volumes (dsh-session-seal) are created unseeded with a copy of the
    // source log as seed. Their header names parentSession, but the copy carries
    // no inherited marker; the first ordinary boundary marker written at or after
    // creation ends that copied prefix.
    if (!sealedVolume) return 0
    const created = Number(header.createdAt)
    if (!Number.isFinite(created) || created <= 0) return null
    // The copied prefix keeps its source timestamps (before creation). The first
    // event created in the new volume marks the cut: an ordinary end-seed when the
    // prefix did not already end in one, otherwise the first own event.
    let earliest = null
    for (const row of records) {
      if (!Number.isSafeInteger(row?.seq) || row.seq < 0) continue
      const time = Number(row.time)
      if (!Number.isFinite(time) || time <= 0 || time < created) continue
      if (earliest === null || row.seq < earliest) earliest = row.seq
    }
    return earliest
  }
  // Nested forks retain their ancestors' markers. An ordinary restart also writes
  // end-seed, but only the fork marker carries inherited: true.
  for (let i = records.length - 1; i >= 0; i--) {
    const row = records[i]
    if (row?.type === 'session/end-seed' && row.data?.inherited === true && Number.isSafeInteger(row.seq) && row.seq >= 0) return row.seq
  }
  return null
}

export function inheritedBoundaryRecord(row) {
  if (row.data?.inherited === true) return { type: row.type, seq: row.seq, data: { inherited: true } }
  return { type: row.type, seq: row.seq, time: row.time, data: {} }
}

export function attemptUsage(data) {
  if (data?.usage) return data.usage
  if (Array.isArray(data?.stream)) {
    for (let i = data.stream.length - 1; i >= 0; i--) {
      const chunk = data.stream[i]?.chunk
      if (chunk?.type === 'usage' && chunk.usage) return chunk.usage
    }
  }
  return null
}
