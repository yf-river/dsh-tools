/** Fresh state: no demo rows. Everything in state is created by real conversation or real actions. */
export function createSeed() {
  return {
    version: 2,
    gateSettings: { quietStart: 22, quietEnd: 8, cooldownMin: 5, dailyLimit: 12 },
    nowDelivered: 0,
    deliveredToday: 0,
    lastNowAt: 0,
    gateRecordSeq: 0,
    decisions: [],
    tasks: [],
    approvals: [],
    gate: [],
    chat: [],
    handled: [],
    streams: [],
    focus: { date: '', items: [] },
    consultations: [],
    reviewRejections: [],
    activeTab: 'chat'
  }
}
