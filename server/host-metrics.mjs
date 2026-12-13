import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { cpus, freemem, totalmem } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

// route.exe reports effective metrics for active routes without requiring the CIM provider.
const windowsNetworkScript = String.raw`
$ErrorActionPreference = 'Stop'
$adapters = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
  Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -ne 'Loopback' }
$adapter = $null

if ($env:HNNSHARE_SAMPLER_INTERFACE) {
  $adapter = $adapters | Where-Object { $_.Name -eq $env:HNNSHARE_SAMPLER_INTERFACE } | Select-Object -First 1
} else {
  $routeExe = Join-Path $env:SystemRoot 'System32/route.exe'
  $ipv4Adapters = @{}
  foreach ($item in $adapters) {
    foreach ($address in $item.GetIPProperties().UnicastAddresses) {
      if ($address.Address.AddressFamily -eq 'InterNetwork') {
        $ipv4Adapters[$address.Address.IPAddressToString] = $item
      }
    }
  }
  $routes = & $routeExe PRINT -4 | ForEach-Object {
    if ($_ -match '^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+.+?\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+)\s*$') {
      $item = $ipv4Adapters[$Matches[1]]
      if ($item) { [PSCustomObject]@{ Adapter = $item; Metric = [int64]$Matches[2] } }
    }
  }
  $adapter = ($routes | Sort-Object Metric | Select-Object -First 1).Adapter

  if (-not $adapter) {
    $ipv6Adapters = @{}
    foreach ($item in $adapters) {
      if ($item.Supports('IPv6')) {
        $index = $item.GetIPProperties().GetIPv6Properties().Index
        $ipv6Adapters[[string]$index] = $item
      }
    }
    $routes = & $routeExe PRINT -6 | ForEach-Object {
      if ($_ -match '^\s*(\d+)\s+(\d+)\s+::/0(?:\s|$)') {
        $item = $ipv6Adapters[$Matches[1]]
        if ($item) { [PSCustomObject]@{ Adapter = $item; Metric = [int64]$Matches[2] } }
      }
    }
    $adapter = ($routes | Sort-Object Metric | Select-Object -First 1).Adapter
  }
}

if ($adapter) {
  $stats = $adapter.GetIPStatistics()
  [PSCustomObject]@{
    interfaceId = $adapter.Id
    receivedBytes = [string]$stats.BytesReceived
    sentBytes = [string]$stats.BytesSent
  } | ConvertTo-Json -Compress
}
`

async function readWindowsNetworkCounters(interfaceName) {
  const windows = process.env.SystemRoot
  if (!windows) return
  const powershell = join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const { stdout } = await execFileAsync(powershell,
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsNetworkScript], {
      timeout: 3000,
      windowsHide: true,
      maxBuffer: 16 * 1024,
      env: { ...process.env, HNNSHARE_SAMPLER_INTERFACE: interfaceName ?? '' },
    })
  if (!stdout.trim()) return
  const { interfaceId, receivedBytes, sentBytes } = JSON.parse(stdout)
  return networkCounters(interfaceId, receivedBytes, sentBytes)
}

function networkCounters(interfaceId, received, sent) {
  if (!interfaceId || !/^\d+$/.test(received) || !/^\d+$/.test(sent)) return
  return { interfaceId, receivedBytes: BigInt(received), sentBytes: BigInt(sent) }
}

function isActiveRoute(flags) {
  const value = Number.parseInt(flags, 16)
  return (value & 0x1) !== 0 && (value & 0x200) === 0
}

function linuxDefaultInterfaces(table, ipv6) {
  const candidates = []
  for (const line of table.trim().split('\n')) {
    const fields = line.trim().split(/\s+/)
    if (ipv6) {
      const [destination, prefix, source, sourcePrefix, , metric, , , flags, name] = fields
      if (destination === '0'.repeat(32) && prefix === '00'
        && source === '0'.repeat(32) && sourcePrefix === '00' && isActiveRoute(flags)) {
        candidates.push({ name, metric: Number.parseInt(metric, 16) })
      }
    } else {
      const [name, destination, , flags, , , metric, mask] = fields
      if (destination === '00000000' && mask === '00000000' && isActiveRoute(flags)) {
        candidates.push({ name, metric: Number(metric) })
      }
    }
  }
  return candidates
    .filter(({ name, metric }) => name !== 'lo' && Number.isFinite(metric))
    .sort((a, b) => a.metric - b.metric)
    .map(({ name }) => name)
}

async function readLinuxAdapter(name, read) {
  if (!name || !/^[A-Za-z0-9_.:-]{1,15}$/.test(name) || name === '.' || name === '..') return
  const directory = `/sys/class/net/${name}`
  const [state, index, received, sent] = await Promise.all([
    read(`${directory}/operstate`),
    read(`${directory}/ifindex`),
    read(`${directory}/statistics/rx_bytes`),
    read(`${directory}/statistics/tx_bytes`),
  ]).catch(() => [])
  // Some virtual adapters report an unknown state even when they carry traffic.
  if (!['up', 'unknown'].includes(state?.trim()) || !/^\d+$/.test(index?.trim())) return
  return networkCounters(`${name}:${index.trim()}`, received?.trim(), sent?.trim())
}

export async function readLinuxNetworkCounters(interfaceName, read = path => readFile(path, 'utf8')) {
  if (interfaceName) return readLinuxAdapter(interfaceName, read)
  for (const path of ['/proc/net/route', '/proc/net/ipv6_route']) {
    const routes = await read(path).catch(() => undefined)
    for (const name of linuxDefaultInterfaces(routes ?? '', path === '/proc/net/ipv6_route')) {
      const counters = await readLinuxAdapter(name, read)
      if (counters) return counters
    }
  }
}

function readSystemNetwork(interfaceName) {
  if (process.platform === 'win32') return readWindowsNetworkCounters(interfaceName)
  if (process.platform === 'linux') return readLinuxNetworkCounters(interfaceName)
}

function cpuCounters(processors) {
  let total = 0
  let idle = 0
  for (const { times } of processors) {
    total += times.user + times.nice + times.sys + times.idle + times.irq
    idle += times.idle
  }
  return { total, idle, cores: processors.length }
}

export function createHostSampler({ uploadCapacityMbps, interfaceName } = {}, {
  readCpus = cpus,
  readTotalMemory = totalmem,
  readFreeMemory = freemem,
  readNetwork = readSystemNetwork,
  now = () => performance.now(),
} = {}) {
  const capacityBps = Number(uploadCapacityMbps) * 1_000_000
  let previousCpu
  let previousNetwork

  return async function sample() {
    const values = {}
    const cpu = cpuCounters(readCpus())
    if (previousCpu?.cores === cpu.cores && cpu.total > previousCpu.total && cpu.idle >= previousCpu.idle) {
      const busyFraction = 1 - (cpu.idle - previousCpu.idle) / (cpu.total - previousCpu.total)
      values.cpuPercent = Math.min(100, Math.max(0, 100 * busyFraction))
    }
    previousCpu = cpu

    const memoryTotalBytes = readTotalMemory()
    const memoryFreeBytes = readFreeMemory()
    if (memoryTotalBytes > 0 && memoryFreeBytes >= 0 && memoryFreeBytes <= memoryTotalBytes) {
      values.memoryTotalBytes = memoryTotalBytes
      values.memoryUsedBytes = memoryTotalBytes - memoryFreeBytes
    }

    let network
    try {
      network = await readNetwork(interfaceName)
    } catch {
      // Host CPU and memory are still available if an adapter disappears or a read times out.
    }
    if (network) {
      const timestamp = now()
      if (previousNetwork?.interfaceId === network.interfaceId && timestamp > previousNetwork.timestamp
        && network.sentBytes >= previousNetwork.sentBytes && network.receivedBytes >= previousNetwork.receivedBytes) {
        const seconds = (timestamp - previousNetwork.timestamp) / 1000
        values.uploadBps = 8 * Number(network.sentBytes - previousNetwork.sentBytes) / seconds
        values.downloadBps = 8 * Number(network.receivedBytes - previousNetwork.receivedBytes) / seconds
        if (Number.isFinite(capacityBps) && capacityBps > 0) {
          values.uploadUtilizationPercent = 100 * values.uploadBps / capacityBps
        }
      }
      previousNetwork = { ...network, timestamp }
    } else {
      previousNetwork = undefined
    }
    return values
  }
}
