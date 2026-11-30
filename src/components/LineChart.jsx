import { useEffect, useMemo, useRef, useState } from "react";

/**
 * Multi-series line chart drawn at the container's real pixel width, so text stays crisp.
 * series: [{ key, label, color, points: [{ t, v }] }] — all series share the same timestamps.
 */
export default function LineChart({ series, height = 260, formatValue = String, formatTime = String, baseline, area = false, label, compact = false }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const node = wrap.current;
    if (!node) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const pad = { top: 14, right: 12, bottom: compact ? 8 : 26, left: compact ? 8 : 64 };
  const geometry = useMemo(() => {
    const values = series.flatMap((item) => item.points.map((point) => point.v)).filter(Number.isFinite);
    if (Number.isFinite(baseline)) values.push(baseline);
    if (!values.length) return null;
    let min = Math.min(...values);
    let max = Math.max(...values);
    const spread = Math.max(max - min, Math.abs(max) * 0.002, 1e-9);
    min -= spread * 0.08;
    max += spread * 0.08;
    const count = Math.max(...series.map((item) => item.points.length));
    const innerW = width - pad.left - pad.right;
    const innerH = height - pad.top - pad.bottom;
    const x = (index) => pad.left + (index / Math.max(count - 1, 1)) * innerW;
    const y = (value) => pad.top + (1 - (value - min) / (max - min)) * innerH;
    const ticks = [0, 1, 2, 3].map((step) => min + ((max - min) * (step + 0.5)) / 4);
    return { min, max, count, x, y, ticks, innerW, innerH };
  }, [series, width, height, baseline, pad.left, pad.right, pad.top, pad.bottom]);

  if (!geometry) return <div className="chart-empty" style={{ height }}>No data yet</div>;
  const { count, x, y, ticks } = geometry;
  const times = series[0].points.map((point) => point.t);

  const onMove = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - box.left - pad.left) / (box.width - pad.left - pad.right);
    setHover(Math.min(count - 1, Math.max(0, Math.round(fraction * (count - 1)))));
  };

  return (
    <div className="line-chart" ref={wrap}>
      <svg width={width} height={height} role="img" aria-label={label} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
        {!compact && ticks.map((tick) => (
          <g key={tick}>
            <line className="chart-grid" x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} />
            <text className="chart-tick" x={pad.left - 10} y={y(tick)} textAnchor="end" dominantBaseline="middle">{formatValue(tick)}</text>
          </g>
        ))}
        {Number.isFinite(baseline) && <line className="chart-baseline" x1={pad.left} x2={width - pad.right} y1={y(baseline)} y2={y(baseline)} />}
        {series.map((item) => {
          const path = item.points.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(point.v).toFixed(1)}`).join("");
          return (
            <g key={item.key}>
              {area && <path className="chart-area" d={`${path}L${x(item.points.length - 1)},${height - pad.bottom}L${x(0)},${height - pad.bottom}Z`} style={{ fill: item.color }} />}
              <path className="chart-line" d={path} style={{ stroke: item.color }} />
            </g>
          );
        })}
        {!compact && [0, Math.floor((count - 1) / 2), count - 1].map((index, position) => (
          <text key={index} className="chart-tick" x={x(index)} y={height - 6} textAnchor={["start", "middle", "end"][position]}>{formatTime(times[index])}</text>
        ))}
        {hover !== null && (
          <g>
            <line className="chart-cursor" x1={x(hover)} x2={x(hover)} y1={pad.top} y2={height - pad.bottom} />
            {series.map((item) => Number.isFinite(item.points[hover]?.v) && (
              <circle key={item.key} cx={x(hover)} cy={y(item.points[hover].v)} r="4.5" style={{ fill: item.color }} className="chart-dot" />
            ))}
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className={`chart-readout ${x(hover) > width / 2 ? "is-left" : ""}`} style={{ left: x(hover) }}>
          <strong>{formatTime(times[hover], true)}</strong>
          {series.map((item) => (
            <span key={item.key}><i style={{ background: item.color }} />{item.label}<b>{formatValue(item.points[hover]?.v, true)}</b></span>
          ))}
        </div>
      )}
    </div>
  );
}
