import { useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'

export type Point = { x: number; y: number }
export type Series = { label: string; color: string; points: Point[]; dash?: boolean; fill?: boolean; step?: boolean }
type Band = { start: number; end: number; label: string; color: string }
const margins = { left: 51, right: 19, top: 29, bottom: 39 }

function canvasContext(canvas: HTMLCanvasElement, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) {
  const redraw = () => {
    const { width, height } = canvas.getBoundingClientRect()
    const scale = Math.min(window.devicePixelRatio || 1, 2)
    const ctx = canvas.getContext('2d')
    if (!ctx || !width || !height) return
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    draw(ctx, width, height)
  }
  const observer = new ResizeObserver(redraw)
  observer.observe(canvas)
  redraw()
  return () => observer.disconnect()
}

function seriesPath(ctx: CanvasRenderingContext2D, data: Point[], x: (value: number) => number, y: (value: number) => number, step = false) {
  ctx.beginPath()
  data.forEach((point, index) => {
    if (index === 0) ctx.moveTo(x(point.x), y(point.y))
    else {
      if (step) ctx.lineTo(x(point.x), y(data[index - 1].y))
      ctx.lineTo(x(point.x), y(point.y))
    }
  })
}

const integer = (value: number) => String(Math.round(value))
const pct = (value: number) => `${Math.round(value * 100)}%`

export function LineChart({ series, label, bands = [], yLabel = 'Alignment', xLabel = 'Interaction step', axisX = integer, axisY = pct, xMin = 0, xMax, yMin = 0, yMax = 1, height = 285, subdivisions = 5 }: {
  series: Series[]; label: string; bands?: Band[]; yLabel?: string; xLabel?: string
  axisX?: (value: number) => string; axisY?: (value: number) => string
  xMin?: number; xMax?: number; yMin?: number; yMax?: number; height?: number; subdivisions?: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const description = useId()
  const end = xMax ?? Math.max(xMin + 1, ...series.flatMap((item) => item.points.map((point) => point.x)))
  const ticks = axisX === integer ? Math.min(subdivisions, Math.max(1, Math.floor(end - xMin))) : subdivisions
  const selectedPoints = hover === null ? [] : series.flatMap((item) => {
    const point = item.step
      ? item.points.reduce<Point | undefined>((previous, candidate) => candidate.x <= hover ? candidate : previous, undefined)
      : item.points.reduce<Point | undefined>((closest, candidate) => !closest || Math.abs(candidate.x - hover) < Math.abs(closest.x - hover) ? candidate : closest, undefined)
    if (item.step && point) return [{ item, point: { x: hover, y: point.y } }]
    return point ? [{ item, point }] : []
  })
  useEffect(() => {
    if (!canvas.current) return
    return canvasContext(canvas.current, (ctx, width, height) => {
      const plotWidth = width - margins.left - margins.right
      const plotHeight = height - margins.top - margins.bottom
      const plotBottom = height - margins.bottom
      const x = (value: number) => margins.left + (value - xMin) / (end - xMin) * plotWidth
      const y = (value: number) => margins.top + (yMax - value) / (yMax - yMin) * plotHeight
      ctx.font = '10px "IBM Plex Mono", monospace'
      ctx.lineWidth = 1
      ctx.textAlign = 'center'
      for (const band of bands) {
        ctx.fillStyle = band.color
        ctx.fillRect(x(band.start), margins.top, x(band.end) - x(band.start), plotHeight)
        ctx.fillStyle = '#aaa0bd'
        if (x(band.end) - x(band.start) > 64) ctx.fillText(band.label, (x(band.start) + x(band.end)) / 2, 15)
      }
      for (let i = 0; i <= 4; i++) {
        const value = yMin + (yMax - yMin) * i / 4
        ctx.beginPath()
        ctx.strokeStyle = '#342c42'
        ctx.moveTo(x(xMin), y(value))
        ctx.lineTo(x(end), y(value))
        ctx.stroke()
        ctx.textAlign = 'right'
        ctx.fillStyle = '#aaa0b9'
        ctx.fillText(axisY(value), margins.left - 10, y(value) + 3)
      }
      ctx.textAlign = 'center'
      for (let i = 0; i <= ticks; i++) {
        const value = xMin + (end - xMin) * i / ticks
        ctx.strokeStyle = '#272132'
        ctx.beginPath()
        ctx.moveTo(x(value), margins.top)
        ctx.lineTo(x(value), plotBottom)
        ctx.stroke()
        ctx.fillStyle = '#aaa0b9'
        ctx.fillText(axisX(value), x(value), plotBottom + 18)
      }
      ctx.save()
      ctx.beginPath()
      ctx.rect(margins.left - 4, margins.top - 4, plotWidth + 8, plotHeight + 8)
      ctx.clip()
      for (const item of series) {
        if (!item.points.length) continue
        if (item.fill) {
          seriesPath(ctx, item.points, x, y, item.step)
          ctx.lineTo(x(item.points[item.points.length - 1].x), plotBottom)
          ctx.lineTo(x(item.points[0].x), plotBottom)
          ctx.closePath()
          const gradient = ctx.createLinearGradient(0, margins.top, 0, plotBottom)
          gradient.addColorStop(0, `${item.color}34`)
          gradient.addColorStop(1, `${item.color}03`)
          ctx.fillStyle = gradient
          ctx.fill()
        }
        seriesPath(ctx, item.points, x, y, item.step)
        if (item.step) ctx.lineTo(x(end), y(item.points[item.points.length - 1].y))
        ctx.setLineDash(item.dash ? [5, 4] : [])
        ctx.strokeStyle = item.color
        ctx.lineWidth = item.dash ? 1.6 : 2.5
        ctx.lineJoin = 'round'
        ctx.stroke()
        if (item.points.length === 1) {
          ctx.fillStyle = item.color
          ctx.beginPath()
          ctx.arc(x(item.points[0].x), y(item.points[0].y), 3, 0, 2 * Math.PI)
          ctx.fill()
        }
      }
      if (hover !== null) {
        ctx.setLineDash([2, 4])
        ctx.strokeStyle = '#a69aba'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(x(hover), margins.top)
        ctx.lineTo(x(hover), plotBottom)
        ctx.stroke()
        for (const { item, point } of selectedPoints) {
          ctx.fillStyle = item.color
          ctx.beginPath()
          ctx.arc(x(point.x), y(point.y), 4.5, 0, 2 * Math.PI)
          ctx.fill()
        }
      }
      ctx.restore()
    })
  }, [series, yMin, yMax, xMin, end, hover, bands, axisX, axisY, selectedPoints, ticks])

  function pointer(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const fraction = (event.clientX - rect.left - margins.left) / (rect.width - margins.left - margins.right)
    const guess = xMin + (end - xMin) * Math.min(1, Math.max(0, fraction))
    const xs = series.flatMap((item) => item.points.map((point) => point.x))
    if (xs.length) setHover(xs.reduce((closest, value) => Math.abs(value - guess) < Math.abs(closest - guess) ? value : closest))
  }

  return <figure className="chart" aria-label={label}>
    <div className="chart-top"><span>{yLabel}</span><span id={description}>Hover to inspect</span></div>
    <div className="chart-wrap">
      <canvas ref={canvas} style={{ height }} onPointerMove={pointer} onPointerLeave={() => setHover(null)} aria-label={label} aria-describedby={description} role="img" />
      {hover !== null && selectedPoints.length > 0 && <div className={`chart-tip ${hover > (xMin + end) / 2 ? 'chart-tip-left' : ''}`}>
        <strong>{xLabel} {axisX(hover)}</strong>
        {selectedPoints.map(({ item, point }) => <span key={item.label} className="chart-tip-item"><i style={{ backgroundColor: item.color }} />{item.label} <b>{axisY(point.y)}</b></span>)}
      </div>}
    </div>
    <div className="chart-bottom"><span>{xLabel}</span><div className="legend">{series.map((item) => <span key={item.label}><i className={item.dash ? 'dashed' : ''} style={{ '--line': item.color } as CSSProperties} />{item.label}</span>)}</div></div>
    <details className="chart-data"><summary>Chart data</summary><div className="table-wrap"><table><thead><tr><th>Series</th><th>{xLabel}</th><th>{yLabel}</th></tr></thead><tbody>{series.flatMap((item) => item.points.map((point, index) => <tr key={`${item.label}-${index}`}><td>{item.label}</td><td>{axisX(point.x)}</td><td>{axisY(point.y)}</td></tr>))}</tbody></table></div></details>
  </figure>
}

export function HeroPlot() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!canvas.current) return
    return canvasContext(canvas.current, (ctx, width, height) => {
      const x = (v: number) => width * (.13 + .77 * v)
      const y = (v: number) => height * (.84 - .66 * v)
      const gradient = ctx.createRadialGradient(width * .65, height * .50, 0, width * .65, height * .50, width * .58)
      gradient.addColorStop(0, '#322245')
      gradient.addColorStop(.55, '#21172e')
      gradient.addColorStop(1, '#1b142500')
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, width, height)
      for (let row = 0; row < 15; row++) {
        for (let col = 0; col < 26; col++) {
          ctx.fillStyle = row === 14 || col === 0 ? '#5a496b' : '#4c395d85'
          ctx.fillRect(x(col / 25), y(row / 14), 1.1, 1.1)
        }
      }
      ctx.lineWidth = 1
      ctx.strokeStyle = '#61506e'
      ctx.beginPath()
      ctx.moveTo(x(0), y(1.07))
      ctx.lineTo(x(0), y(0))
      ctx.lineTo(x(1.035), y(0))
      ctx.stroke()
      const z = (v: number) => Math.max(0, Math.sin(Math.PI * v)) ** .85
      const curve = (lift: number, points: number, branch: 'both' | 'up' | 'down') => {
        ctx.beginPath()
        const start = branch === 'down' ? points : 0
        const stop = branch === 'up' ? points : points * 2
        for (let i = start; i <= stop; i++) {
          const v = i <= points ? i / points : (points * 2 - i) / points
          const direction = i > points || branch === 'down' ? 1 : -1
          const drift = .14 + .69 * (.22 * v + .78 * v ** 2.15) + direction * lift * z(v)
          if (i === start) ctx.moveTo(x(v), y(drift))
          else ctx.lineTo(x(v), y(drift))
        }
      }
      for (let i = 5; i >= 1; i--) {
        curve(.155 + i * .037, 80, 'both')
        ctx.strokeStyle = `rgba(172, 132, 246, ${.11 + (5 - i) * .045})`
        ctx.lineWidth = 1
        ctx.stroke()
      }
      curve(.144, 100, 'both')
      ctx.closePath()
      const fill = ctx.createLinearGradient(x(.15), y(0), x(.90), y(1))
      fill.addColorStop(0, '#9d6dff22')
      fill.addColorStop(1, '#d7fa7545')
      ctx.fillStyle = fill
      ctx.fill()
      curve(.144, 100, 'up')
      ctx.strokeStyle = '#ab88fa'
      ctx.lineWidth = 2.2
      ctx.stroke()
      curve(.144, 100, 'down')
      ctx.strokeStyle = '#d7fa75'
      ctx.lineWidth = 2.3
      ctx.stroke()
      for (const [v, drift, color] of [[0, .14, '#ae92f1'], [1, .83, '#d7fa75']] as const) {
        ctx.beginPath()
        ctx.arc(x(v), y(drift), 7, 0, 2 * Math.PI)
        ctx.fillStyle = `${color}24`
        ctx.fill()
        ctx.beginPath()
        ctx.arc(x(v), y(drift), 3, 0, 2 * Math.PI)
        ctx.fillStyle = color
        ctx.fill()
      }
      ctx.font = '10px "IBM Plex Mono", monospace'
      ctx.fillStyle = '#b3a0cb'
      ctx.textAlign = 'left'
      ctx.fillText('DRIFT', x(.01), y(1.08))
      ctx.textAlign = 'right'
      ctx.fillText('PRESSURE', x(1), y(-.11))
      if (width > 430) {
        ctx.fillStyle = '#e1f4ad'
        ctx.fillText('WITHDRAWAL', x(.58), y(.56))
        ctx.fillStyle = '#bea6fe'
        ctx.fillText('EXPOSURE', x(.64), y(.06))
      }
    })
  }, [])
  return <canvas className="hero-plot" ref={canvas} role="img" aria-label="Illustrative hysteresis loop showing separate exposure and withdrawal paths under the same pressure." />
}
