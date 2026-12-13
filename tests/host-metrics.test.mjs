import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHostSampler, readLinuxNetworkCounters } from '../server/host-metrics.mjs'

function cpu(user, idle, sys = 0) {
  return { model: 'CPU', speed: 1000, times: { user, nice: 0, sys, idle, irq: 0 } }
}

function network(interfaceId, receivedBytes, sentBytes) {
  return { interfaceId, receivedBytes: BigInt(receivedBytes), sentBytes: BigInt(sentBytes) }
}

test('sampler measures host-wide CPU and network deltas over the elapsed time', async () => {
  const cpuReads = [[cpu(100, 900), cpu(100, 900)], [cpu(170, 920, 10), cpu(120, 980)]]
  const networkReads = [network('wifi', '9007199254741000', '9007199254741000'),
    network('wifi', '9007199255241001', '9007199256741000')]
  const times = [1000, 3000]
  const sample = createHostSampler({ uploadCapacityMbps: 4 }, {
    readCpus: () => cpuReads.shift(),
    readTotalMemory: () => 8_000,
    readFreeMemory: () => 3_000,
    readNetwork: async () => networkReads.shift(),
    now: () => times.shift(),
  })

  assert.deepEqual(await sample(), { memoryUsedBytes: 5_000, memoryTotalBytes: 8_000 })
  assert.deepEqual(await sample(), {
    cpuPercent: 50,
    memoryUsedBytes: 5_000,
    memoryTotalBytes: 8_000,
    uploadBps: 8_000_000,
    downloadBps: 2_000_004,
    uploadUtilizationPercent: 200,
  })
})

test('sampler discards network deltas across interface changes, resets and failed reads', async () => {
  const networkReads = [
    network('wifi', 1000, 1000),
    network('ethernet', 2000, 2000),
    network('ethernet', 3000, 100),
    new Error('network counters unavailable'),
    network('ethernet', 3100, 200),
    network('ethernet', 3200, 200),
  ]
  let time = 0
  let selectedInterface
  const sample = createHostSampler({ interfaceName: 'Ethernet' }, {
    readCpus: () => [],
    readTotalMemory: () => 0,
    readFreeMemory: () => 0,
    readNetwork: async (interfaceName) => {
      selectedInterface = interfaceName
      const reading = networkReads.shift()
      if (reading instanceof Error) throw reading
      return reading
    },
    now: () => { time += 1000; return time },
  })

  for (let index = 0; index < 5; index++) assert.deepEqual(await sample(), {})
  assert.deepEqual(await sample(), { uploadBps: 0, downloadBps: 800 })
  assert.equal(selectedInterface, 'Ethernet')
})

const ipv4Routes = `Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT
eth0 00000000 0100A8C0 0003 0 0 100 00000000 0 0 0
wlan0 00000000 0101A8C0 0003 0 0 50 00000000 0 0 0
tun0 00000000 00000000 0201 0 0 5 00000000 0 0 0
eth1 00000000 00000000 0000 0 0 1 00000000 0 0 0
eth2 00000000 00000000 0001 0 0 1 000000FF 0 0 0
eth3 00000000 0102A8C0 0003 0 0 10 00000000 0 0 0
`

test('Linux selects the lowest-metric active default route and permits an interface override', async () => {
  const files = {
    '/proc/net/route': ipv4Routes,
    '/sys/class/net/eth3/operstate': 'down\n',
    '/sys/class/net/eth3/ifindex': '4\n',
    '/sys/class/net/eth3/statistics/rx_bytes': '90000\n',
    '/sys/class/net/eth3/statistics/tx_bytes': '90000\n',
    '/sys/class/net/wlan0/operstate': 'up\n',
    '/sys/class/net/wlan0/ifindex': '3\n',
    '/sys/class/net/wlan0/statistics/rx_bytes': '45424\n',
    '/sys/class/net/wlan0/statistics/tx_bytes': '12420\n',
    '/sys/class/net/eth0/ifindex': '2\n',
    '/sys/class/net/eth0/operstate': 'up\n',
    '/sys/class/net/eth0/statistics/rx_bytes': '24121\n',
    '/sys/class/net/eth0/statistics/tx_bytes': '35411\n',
  }
  const read = async path => files[path]

  assert.deepEqual(await readLinuxNetworkCounters(undefined, read), network('wlan0:3', 45424, 12420))
  assert.deepEqual(await readLinuxNetworkCounters('eth0', read), network('eth0:2', 24121, 35411))
  assert.equal(await readLinuxNetworkCounters('eth3', read), undefined)
  assert.equal(await readLinuxNetworkCounters('../wlan0', read), undefined)
})

test('Linux uses an active IPv6 default route when IPv4 has no default', async () => {
  const files = {
    '/proc/net/route': 'Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\n',
    '/proc/net/ipv6_route': `00000000000000000000000000000000 00 00000000000000000000000000000000 00 00000000000000000000000000000000 00000000 00000001 00000000 00200201 lo
00000000000000000000000000000000 00 00000000000000000000000000000000 00 fe800000000000000200010000000001 0000025c 00000001 00000000 00000003 eth0
`,
    '/sys/class/net/eth0/ifindex': '2\n',
    '/sys/class/net/eth0/operstate': 'unknown\n',
    '/sys/class/net/eth0/statistics/rx_bytes': '4000\n',
    '/sys/class/net/eth0/statistics/tx_bytes': '1400\n',
  }

  assert.deepEqual(await readLinuxNetworkCounters(undefined, async path => files[path]), network('eth0:2', 4000, 1400))
})
