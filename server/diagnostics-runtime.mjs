import { createDiagnostics, createDiagnosticsApp } from './diagnostics.mjs'
import { createHostSampler } from './host-metrics.mjs'

export function startDiagnosticsRuntime({ secret, port, databasePath }) {
  const capacity = Number(process.env.HNNSHARE_UPLOAD_CAPACITY_MBPS)
  const uploadCapacityMbps = Number.isFinite(capacity) && capacity > 0 ? capacity : undefined
  try {
    const diagnostics = createDiagnostics({ secret, databasePath, uploadCapacityMbps })
    const sampleHost = createHostSampler({ uploadCapacityMbps, interfaceName: process.env.HNNSHARE_DIAGNOSTICS_INTERFACE })
    const admin = createDiagnosticsApp(diagnostics).listen(port, '127.0.0.1', () => {
      console.log(`HNNShare 관리자 http://127.0.0.1:${port}/admin`)
    })
    admin.on('error', error => console.warn('HNNShare 관리자 서버:', error.message))
    let busy = false
    let closed = false
    let reportedError = false
    async function collect() {
      if (busy || closed) return
      busy = true
      try {
        const values = await sampleHost()
        if (!closed) diagnostics.recordHost(values)
        reportedError = false
      } catch (error) {
        if (!reportedError && !closed) console.warn('HNNShare 서버 통계:', error.message)
        reportedError = true
      } finally {
        busy = false
      }
    }
    const timer = setInterval(collect, 5000)
    timer.unref()
    void collect()
    return {
      diagnostics,
      close() {
        if (closed) return
        closed = true
        clearInterval(timer)
        admin.close()
        admin.closeAllConnections()
        diagnostics.close()
      },
    }
  } catch (error) {
    console.warn('HNNShare 관리자 서버:', error.message)
    return { diagnostics: undefined, close() {} }
  }
}
