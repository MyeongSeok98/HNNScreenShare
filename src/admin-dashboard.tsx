import { useEffect, useMemo, useState, type PointerEvent } from 'react'
import { Activity, ArrowDownToLine, Clock3, MonitorPlay, MonitorUp, Network, Server, ShieldCheck } from 'lucide-react'
import { mergeDiagnostics, timelineSegments, trackScope, type ChartPoint, type Diagnostics, type HostMetrics, type TrackDirection, type TrackMetrics } from './admin-dashboard-data'
import { Brand } from './room-ui'
import './admin-dashboard.css'

const ranges = [[5, '5분'], [30, '30분'], [60, '1시간']] as const
type Minutes = (typeof ranges)[number][0]

const categories = [
  { id: 'host', label: '서버', icon: Server },
  { id: 'publisher', label: '송출자', icon: MonitorUp },
  { id: 'viewer', label: '시청자', icon: MonitorPlay },
  { id: 'network', label: '네트워크', icon: Network },
] as const
type Category = (typeof categories)[number]['id']

const colors = ['#b4a0ff', '#68d9c6']
const reasons = ['제한 없음', 'CPU', '대역폭', '기타']
const reasonValues: Record<string, number> = { none: 0, cpu: 1, bandwidth: 2, other: 3 }
const shortTime = new Intl.DateTimeFormat('ko-KR', { hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
const preciseTime = new Intl.DateTimeFormat('ko-KR', { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const valueFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 })

type Series<M> = { label: string, read: (metrics: M) => number | undefined }
type ChartSpec<M> = {
  title: string
  unit?: string
  minimumMax?: number
  categories?: string[]
  series: Series<M>[]
}

const mbps = (value: number | undefined) => value === undefined ? undefined : value / 1_000_000
const gib = (value: number | undefined) => value === undefined ? undefined : value / (1024 ** 3)

const hostCharts: ChartSpec<HostMetrics>[] = [
  { title: 'CPU 사용률', unit: '%', minimumMax: 100, series: [{ label: '사용률', read: m => m.cpuPercent }] },
  { title: '메모리', unit: 'GiB', series: [{ label: '사용 중', read: m => gib(m.memoryUsedBytes) }, { label: '전체', read: m => gib(m.memoryTotalBytes) }] },
  { title: '서버 네트워크 전송량', unit: 'Mbps', series: [{ label: '업로드', read: m => mbps(m.uploadBps) }, { label: '다운로드', read: m => mbps(m.downloadBps) }] },
  { title: '업로드 회선 점유율', unit: '%', minimumMax: 100, series: [{ label: '점유율', read: m => m.uploadUtilizationPercent }] },
]

const availableUpload: ChartSpec<TrackMetrics> = {
  title: '추정 업로드 대역폭', unit: 'Mbps',
  series: [{ label: '가용 대역폭', read: m => mbps(m.availableUploadBps) }],
}

const publisherCharts: ChartSpec<TrackMetrics>[] = [
  { title: '캡처 및 인코딩 프레임률', unit: 'fps', series: [{ label: '캡처', read: m => m.captureFps }, { label: '인코딩', read: m => m.encodeFps }] },
  { title: '송출 비트레이트', unit: 'Mbps', series: [{ label: '비트레이트', read: m => mbps(m.bitrateBps) }] },
  { title: '프레임당 인코딩 시간', unit: 'ms', series: [{ label: '인코딩 시간', read: m => m.encodeMs }] },
  { title: '품질 제한 원인', categories: reasons, series: [{ label: '제한 원인', read: m => m.qualityLimitationReason === undefined ? undefined : reasonValues[m.qualityLimitationReason] }] },
  availableUpload,
]

const viewerCharts: ChartSpec<TrackMetrics>[] = [
  { title: '수신 해상도', unit: 'px', series: [{ label: '너비', read: m => m.receiveWidth }, { label: '높이', read: m => m.receiveHeight }] },
  { title: '수신 프레임률', unit: 'fps', series: [{ label: '수신', read: m => m.receiveFps }] },
  { title: '수신 비트레이트', unit: 'Mbps', series: [{ label: '비트레이트', read: m => mbps(m.bitrateBps) }] },
  { title: '프레임당 디코딩 시간', unit: 'ms', series: [{ label: '디코딩 시간', read: m => m.decodeMs }] },
  { title: '누락 프레임', unit: '프레임', series: [{ label: '누락', read: m => m.framesDropped }] },
  { title: '영상 멈춤 횟수', unit: '회', series: [{ label: '멈춤', read: m => m.freezeCount }] },
  { title: '영상 멈춤 시간', unit: 'ms', series: [{ label: '멈춤 시간', read: m => m.freezeMs }] },
]

const networkCharts: ChartSpec<TrackMetrics>[] = [
  { title: '패킷 손실률', unit: '%', series: [{ label: '손실률', read: m => m.lossPercent }] },
  { title: '왕복 지연 (RTT)', unit: 'ms', series: [{ label: '왕복 지연', read: m => m.rttMs }] },
  { title: '도착 간격 변동 (지터)', unit: 'ms', series: [{ label: '지터', read: m => m.jitterMs }] },
]

const publisherNetworkCharts: ChartSpec<TrackMetrics>[] = [
  ...networkCharts,
  availableUpload,
]

type Bounds = { from: number, to: number, intervalMs: number }
type Sample<M> = { timestamp: string, metrics: M }

function axisMaximum(highest: number) {
  if (highest <= 0) return 1
  const step = 10 ** Math.floor(Math.log10(highest / 4))
  const multiple = [1, 2, 2.5, 5, 10].find(candidate => candidate * step >= highest / 4) ?? 10
  return multiple * step * 4
}

function showValue(value: number | undefined, unit?: string, choices?: string[]) {
  if (value === undefined || !Number.isFinite(value)) return '—'
  return choices?.[value] ?? `${valueFormat.format(value)}${unit ? (unit === '%' ? unit : ` ${unit}`) : ''}`
}

function nearest(points: ChartPoint[], time: number, tolerance: number) {
  let best: ChartPoint | undefined
  for (const point of points) {
    if (Math.abs(point.time - time) <= tolerance && (!best || Math.abs(point.time - time) < Math.abs(best.time - time))) best = point
  }
  return best?.value
}

function MetricChart<M>({ spec, samples, bounds, note }: {
  spec: ChartSpec<M>, samples: readonly Sample<M>[], bounds: Bounds, note?: string,
}) {
  const [cursor, setCursor] = useState<number>()
  const { from, to, intervalMs } = bounds
  const duration = to - from
  const { series, unit, categories: categoryValues } = spec
  const timelines = useMemo(() => series.map(item => timelineSegments(samples, sample => item.read(sample.metrics), intervalMs)), [samples, series, intervalMs])
  const pointSets = useMemo(() => timelines.map(segments => segments.flat()), [timelines])
  const hasData = pointSets.some(points => points.length > 0)
  const maximum = categoryValues ? categoryValues.length - 1 : Math.max(spec.minimumMax ?? 0, axisMaximum(Math.max(0, ...pointSets.flat().map(point => point.value))))
  const tickValues = categoryValues ? categoryValues.map((_, index) => index).reverse() : [1, .75, .5, .25, 0].map(ratio => maximum * ratio)
  const x = (time: number) => Math.max(0, Math.min(1, (time - from) / duration)) * 1000
  const y = (value: number) => 98 - Math.max(0, Math.min(1, value / maximum)) * 96
  const cursorIsVisible = cursor !== undefined && cursor >= from && cursor <= to
  const latest = samples.reduce<Sample<M> | undefined>((sample, next) => !sample || next.timestamp >= sample.timestamp ? next : sample, undefined)

  function setPointerTime(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    if (box.width > 0) setCursor(from + Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * duration)
  }

  return <article className="diagnostics-chart" aria-label={spec.title}>
    <div className="diagnostics-chart-heading"><h3>{spec.title}</h3>{unit && <span>{unit}</span>}</div>
    {note && <p className="diagnostics-chart-note">{note}</p>}
    <div className="diagnostics-legend">
      {series.map((item, index) => <span className="diagnostics-legend-item" key={item.label}>
        <i style={{ background: colors[index] }}/><span>{item.label}</span><b>{showValue(latest && item.read(latest.metrics), unit, categoryValues)}</b>
      </span>)}
    </div>
    <div className="diagnostics-plot-grid">
      <div className="diagnostics-y-axis" aria-hidden="true">
        {tickValues.map(value => <span key={value} style={{ top: `${y(value)}%` }}>{categoryValues?.[value] ?? valueFormat.format(value)}</span>)}
      </div>
      <div className="diagnostics-plot" onPointerMove={hasData ? setPointerTime : undefined} onPointerLeave={() => setCursor(undefined)}
        tabIndex={hasData ? 0 : undefined} aria-label={hasData ? `${spec.title} 그래프, 방향키로 시각 선택` : undefined}
        onBlur={() => setCursor(undefined)} onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          setCursor(current => Math.max(from, Math.min(to, (current ?? to) + (event.key === 'ArrowLeft' ? -intervalMs : intervalMs))))
          event.preventDefault()
        }}>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          {tickValues.map(value => <line className="diagnostics-gridline" key={value} x1={0} x2={1000} y1={y(value)} y2={y(value)}/>)}
          {[0, 250, 500, 750, 1000].map(tick => <line className="diagnostics-gridline diagnostics-gridline-time" key={tick} x1={tick} x2={tick} y1={2} y2={98}/>)}
          {timelines.map((segments, seriesIndex) => <g key={series[seriesIndex].label} stroke={colors[seriesIndex]}>
            {segments.map((segment, segmentIndex) => {
              const [first, ...rest] = segment
              if (!rest.length) return <path className="diagnostics-point" key={segmentIndex} d={`M${x(first.time)},${y(first.value)}h.001`}/>
              const path = rest.map((point => categoryValues ? `H${x(point.time)}V${y(point.value)}` : `L${x(point.time)},${y(point.value)}`)).join(' ')
              return <path className="diagnostics-series" key={segmentIndex} d={`M${x(first.time)},${y(first.value)} ${path}`}/>
            })}
          </g>)}
          {cursorIsVisible && <line className="diagnostics-crosshair" x1={x(cursor)} x2={x(cursor)} y1={0} y2={100}/>}
        </svg>
        {!hasData && <div className="diagnostics-chart-empty">수집된 값이 없어요</div>}
        {cursorIsVisible && <div className={`diagnostics-tooltip${x(cursor) > 520 ? ' diagnostics-tooltip-left' : ''}`} style={{ left: `${x(cursor) / 10}%` }} role="status">
          <time dateTime={new Date(cursor).toISOString()}>{preciseTime.format(cursor)}</time>
          {series.map((item, index) => <span key={item.label}>{item.label}<b>{showValue(nearest(pointSets[index], cursor, intervalMs / 2), unit, categoryValues)}</b></span>)}
        </div>}
      </div>
      <div className="diagnostics-x-axis" aria-hidden="true">
        {[0, .25, .5, .75, 1].map(ratio => <time key={ratio}>{shortTime.format(from + duration * ratio)}</time>)}
      </div>
    </div>
  </article>
}

function Filter({ label, values, current, onChange }: { label: string, values: string[], current?: string, onChange: (value: string) => void }) {
  return <label className="diagnostics-filter"><span>{label}</span>
    <select value={current ?? ''} disabled={!values.length} onChange={event => onChange(event.currentTarget.value)}>
      {!values.length && <option value="">선택할 항목 없음</option>}
      {values.map(value => <option key={value} value={value}>{label} {value.slice(0, 8)}</option>)}
    </select>
  </label>
}

function useDiagnostics(minutes: Minutes) {
  const [result, setResult] = useState<{ minutes: Minutes, data: Diagnostics }>()
  const [issue, setIssue] = useState<{ minutes: Minutes, message: string }>()
  useEffect(() => {
    const controller = new AbortController()
    let cached: Diagnostics | undefined
    let busy = false
    async function refresh() {
      if (busy) return
      busy = true
      try {
        const after = cached ? `&after=${Date.parse(cached.generatedAt)}` : ''
        const response = await fetch(`/api/diagnostics?minutes=${minutes}${after}`, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const next: Diagnostics = await response.json()
        if (next.schemaVersion !== 1 || next.durationMinutes !== minutes || !Array.isArray(next.host) || !Array.isArray(next.tracks)
          || !Number.isFinite(Date.parse(next.generatedAt)) || !Number.isFinite(Date.parse(next.from))
          || !(Date.parse(next.to) > Date.parse(next.from)) || !(next.sampleIntervalMs > 0)) throw new Error('Invalid diagnostics')
        if (controller.signal.aborted) return
        cached = mergeDiagnostics(cached, next)
        setResult({ minutes, data: cached })
        setIssue(undefined)
      } catch {
        if (!controller.signal.aborted) setIssue({ minutes, message: '통계를 불러오지 못했어요. 5초마다 다시 연결해요.' })
      } finally {
        busy = false
      }
    }
    void refresh()
    const interval = window.setInterval(refresh, 5000)
    return () => {
      window.clearInterval(interval)
      controller.abort()
    }
  }, [minutes])
  return { data: result?.minutes === minutes ? result.data : undefined, error: issue?.minutes === minutes ? issue.message : undefined }
}

export default function AdminDashboard() {
  const [category, setCategory] = useState<Category>('host')
  const [minutes, setMinutes] = useState<Minutes>(5)
  const [networkDirection, setNetworkDirection] = useState<TrackDirection>('inbound')
  const [room, setRoom] = useState<string>()
  const [track, setTrack] = useState<string>()
  const [participants, setParticipants] = useState<Partial<Record<TrackDirection, string>>>({})
  const { data, error } = useDiagnostics(minutes)
  const direction = category === 'publisher' ? 'outbound' : category === 'viewer' ? 'inbound' : networkDirection
  const participant = participants[direction]
  const scope = useMemo(() => trackScope(data?.tracks ?? [], direction, { room, track, participant }), [data?.tracks, direction, room, track, participant])
  const bounds = data && { from: Date.parse(data.from), to: Date.parse(data.to), intervalMs: data.sampleIntervalMs }
  const trackCharts = category === 'publisher' ? publisherCharts : category === 'viewer' ? viewerCharts : direction === 'outbound' ? publisherNetworkCharts : networkCharts
  const currentCategory = categories.find(item => item.id === category)!

  useEffect(() => {
    const oldTitle = document.title
    document.title = 'HNNShare · 관리자 통계'
    return () => { document.title = oldTitle }
  }, [])

  return <div className="diagnostics">
    <header className="diagnostics-header">
      <div className="diagnostics-header-inner">
        <div className="diagnostics-brand"><Brand compact/><span aria-hidden="true"/><b>관리자</b></div>
        <div className="diagnostics-local"><ShieldCheck aria-hidden="true"/>이 PC에서만 접속</div>
      </div>
    </header>
    <main className="diagnostics-main">
      <div className="diagnostics-intro">
        <div><h1>관리자 통계</h1><p>화면 공유 상태와 연결 품질을 시간대별로 확인하세요.</p></div>
        <a className="diagnostics-export" href={`/api/diagnostics/export?minutes=${minutes}`} aria-label={`최근 ${ranges.find(([value]) => value === minutes)?.[1]} 통계 JSON 내보내기`}>
          <ArrowDownToLine aria-hidden="true"/>JSON 내보내기
        </a>
      </div>
      <div className="diagnostics-toolbar">
        <nav className="diagnostics-categories" aria-label="통계 분류">
          {categories.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={category === id} onClick={() => setCategory(id)}>
            <Icon aria-hidden="true"/>{label}
          </button>)}
        </nav>
        <div className="diagnostics-time-controls">
          <div className="diagnostics-range" role="group" aria-label="조회 기간">
            <Clock3 aria-hidden="true"/>
            {ranges.map(([value, label]) => <button key={value} type="button" aria-pressed={minutes === value} onClick={() => setMinutes(value)}>{label}</button>)}
          </div>
        </div>
      </div>
      {error && <p className="diagnostics-error" role="status">{error}</p>}
      <section aria-labelledby="diagnostics-category" className="diagnostics-section">
        <div className="diagnostics-section-heading">
          <h2 id="diagnostics-category">{currentCategory.label} 지표</h2>
          <div className="diagnostics-refresh" data-ready={!!data && !error}>
            <i aria-hidden="true"/>{error ? '연결 오류' : data ? '5초마다 갱신' : '연결 중'}
            {data && <time dateTime={data.generatedAt} title="마지막 갱신 시각">{preciseTime.format(Date.parse(data.generatedAt))}</time>}
          </div>
        </div>
        {category !== 'host' && <div className="diagnostics-filters">
          {category === 'network' && <label className="diagnostics-filter"><span>연결 방향</span>
            <select value={direction} onChange={event => setNetworkDirection(event.currentTarget.value as TrackDirection)}>
              <option value="inbound">시청 연결</option><option value="outbound">송출 연결</option>
            </select>
          </label>}
          <Filter label="방" values={scope.rooms} current={scope.selection.room} onChange={value => { setRoom(value); setTrack(undefined) }}/>
          <Filter label="공유 화면" values={scope.tracks} current={scope.selection.track} onChange={value => { setRoom(scope.selection.room); setTrack(value) }}/>
          <Filter label={direction === 'outbound' ? '송출자' : '시청자'} values={scope.participants} current={scope.selection.participant} onChange={value => {
            setRoom(scope.selection.room)
            setTrack(scope.selection.track)
            setParticipants(current => ({ ...current, [direction]: value }))
          }}/>
        </div>}
        {data && bounds ? <>
          {category !== 'host' && !scope.samples.length ? <div className="diagnostics-empty"><Activity aria-hidden="true"/><h3>선택한 기간에 {direction === 'outbound' ? '송출' : '시청'} 기록이 없어요</h3><p>조회 기간을 넓히거나 화면 공유가 시작된 뒤 다시 확인하세요.</p></div> :
            <div className="diagnostics-chart-grid">
              {category === 'host' ? hostCharts.map((spec, index) => <MetricChart key={spec.title} spec={spec} samples={data.host} bounds={bounds}
                note={index === 3 ? data.uploadCapacityMbps === null ? '업로드 회선 속도를 설정하면 점유율이 표시돼요.' : `설정된 회선 속도 ${valueFormat.format(data.uploadCapacityMbps)} Mbps` : undefined}/>) :
                trackCharts.map(spec => <MetricChart key={`${category}-${direction}-${scope.selection.track}-${scope.selection.participant}-${spec.title}`} spec={spec} samples={scope.samples} bounds={bounds}/>)}
            </div>}
          <p className="diagnostics-footnote">시각은 이 PC의 시간대를 사용해요. 측정할 수 없는 값은 그래프에서 비워 둬요.</p>
        </> : !error && <div className="diagnostics-empty" role="status"><Activity aria-hidden="true"/><p>통계를 불러오는 중이에요.</p></div>}
      </section>
    </main>
  </div>
}
