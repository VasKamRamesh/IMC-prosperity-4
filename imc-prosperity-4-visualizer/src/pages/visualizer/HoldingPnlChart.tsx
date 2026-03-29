import Highcharts from 'highcharts';
import { ReactNode } from 'react';
import { ActivityLogRow } from '../../models.ts';
import { useStore } from '../../store.ts';
import { Chart } from './Chart.tsx';

export interface HoldingPnlChartProps {
  symbols: string[];
}

function getMidPricesBySymbol(activityLogs: ActivityLogRow[], symbols: string[]): Record<string, Map<number, number>> {
  const midPricesBySymbol: Record<string, Map<number, number>> = {};

  for (const symbol of symbols) {
    midPricesBySymbol[symbol] = new Map<number, number>();
  }

  for (const row of activityLogs) {
    if (midPricesBySymbol[row.product] !== undefined) {
      midPricesBySymbol[row.product].set(row.timestamp, row.midPrice);
    }
  }

  return midPricesBySymbol;
}

export function HoldingPnlChart({ symbols }: HoldingPnlChartProps): ReactNode {
  const algorithm = useStore(state => state.algorithm)!;
  const midPricesBySymbol = getMidPricesBySymbol(algorithm.activityLogs, symbols);

  const cumulativeHoldingPnlBySymbol: Record<string, [number, number][]> = {};
  const runningTotals: Record<string, number> = {};
  const previousMidPrices: Record<string, number | null> = {};
  const previousPositions: Record<string, number | null> = {};

  for (const symbol of symbols) {
    cumulativeHoldingPnlBySymbol[symbol] = [];
    runningTotals[symbol] = 0;
    previousMidPrices[symbol] = null;
    previousPositions[symbol] = null;
  }

  for (const row of algorithm.data) {
    for (const symbol of symbols) {
      const currentMidPrice = midPricesBySymbol[symbol].get(row.state.timestamp);
      if (currentMidPrice === undefined) {
        continue;
      }

      const previousMidPrice = previousMidPrices[symbol];
      const previousPosition = previousPositions[symbol];

      // Holding PnL for the move from t-1 to t must use the position that was
      // already being carried during that interval, i.e. the previous row's
      // position, not the current row's position.
      if (previousMidPrice !== null && previousPosition !== null) {
        runningTotals[symbol] += previousPosition * (currentMidPrice - previousMidPrice);
      }

      cumulativeHoldingPnlBySymbol[symbol].push([row.state.timestamp, runningTotals[symbol]]);
      previousMidPrices[symbol] = currentMidPrice;
      previousPositions[symbol] = row.state.position[symbol] || 0;
    }
  }

  const series: Highcharts.SeriesOptionsType[] = symbols.map((symbol, i) => ({
    type: 'line',
    name: symbol,
    data: cumulativeHoldingPnlBySymbol[symbol],
    colorIndex: (i + 1) % 10,
  }));

  return <Chart title="Holding PnL (Cumulative)" series={series} />;
}
