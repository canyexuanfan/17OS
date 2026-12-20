// Overlap only the first local control read with window navigation. Never
// open a market source, activate a worker or persist a snapshot here.
export function prepareInitialDock(store, current) {
  let read = store.read().catch(() => null)
  function cancel() {
    read = null
    clearTimeout(expiry)
  }
  const expiry = setTimeout(cancel, 5000)
  expiry.unref()
  return {
    cancel,
    async take(market, valid) {
      const first = read
      cancel()
      const live = () => current() && valid()
      if (!live()) return []
      const snapshot = await first
      return live() ? market.dockContributions(live, snapshot) : []
    }
  }
}
