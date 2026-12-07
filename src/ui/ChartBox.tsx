import { useEffect, useRef } from 'react';
import { Chart, registerables, type ChartConfiguration } from 'chart.js';

Chart.register(...registerables);
Chart.defaults.font.family = "'Inter', system-ui, sans-serif";
Chart.defaults.font.size = 11;
Chart.defaults.color = '#4a4e55';
Chart.defaults.plugins.legend.labels.boxWidth = 10;
Chart.defaults.animation = false;

export function ChartBox({ config, height = 260 }: { config: ChartConfiguration; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ch = new Chart(ref.current!, { ...config, options: { maintainAspectRatio: false, responsive: true, ...config.options } });
    return () => ch.destroy();
  }, [config]);
  return (
    <div style={{ height }}>
      <canvas ref={ref} />
    </div>
  );
}
