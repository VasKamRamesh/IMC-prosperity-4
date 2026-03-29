import Highcharts from 'highcharts';
import { ReactNode } from 'react';
import { Order, ProsperitySymbol, Trade } from '../../models.ts';
import { useStore } from '../../store.ts';
import { Chart } from './Chart.tsx';

export interface OrdersChartProps {
  symbol: ProsperitySymbol;
}

const SUBMISSION = 'SUBMISSION';

function getBestBidAndAsk(orderDepth: {
  buyOrders: Record<number, number>;
  sellOrders: Record<number, number>;
} | null | undefined): [number | null, number | null] {
  if (!orderDepth) {
    return [null, null];
  }

  const buyPrices = Object.keys(orderDepth.buyOrders).map(Number);
  const sellPrices = Object.keys(orderDepth.sellOrders).map(Number);

  const bestBid = buyPrices.length > 0 ? Math.max(...buyPrices) : null;
  const bestAsk = sellPrices.length > 0 ? Math.min(...sellPrices) : null;

  return [bestBid, bestAsk];
}

function getOwnTradeSide(trade: Trade): 'BUY' | 'SELL' | null {
  if (trade.buyer === SUBMISSION) {
    return 'BUY';
  }

  if (trade.seller === SUBMISSION) {
    return 'SELL';
  }

  return null;
}

function getSubmittedOrderPrice(orders: Order[], side: 'BUY' | 'SELL'): number | null {
  const relevantOrders = orders.filter(order => (side === 'BUY' ? order.quantity > 0 : order.quantity < 0));
  if (relevantOrders.length === 0) {
    return null;
  }

  return side === 'BUY'
    ? Math.max(...relevantOrders.map(order => order.price))
    : Math.min(...relevantOrders.map(order => order.price));
}

function getAverageFillPrice(trades: Trade[], timestamp: number, side: 'BUY' | 'SELL'): number | null {
  const relevantTrades = trades.filter(
    trade => trade.timestamp === timestamp && getOwnTradeSide(trade) === side,
  );

  if (relevantTrades.length === 0) {
    return null;
  }

  let totalQuantity = 0;
  let totalNotional = 0;

  for (const trade of relevantTrades) {
    totalQuantity += trade.quantity;
    totalNotional += trade.price * trade.quantity;
  }

  return totalQuantity > 0 ? totalNotional / totalQuantity : null;
}

export function OrdersChart({ symbol }: OrdersChartProps): ReactNode {
  const algorithm = useStore(state => state.algorithm)!;

  const bestBidData: Highcharts.PointOptionsObject[] = [];
  const bestAskData: Highcharts.PointOptionsObject[] = [];
  const submittedBuyData: Highcharts.PointOptionsObject[] = [];
  const submittedSellData: Highcharts.PointOptionsObject[] = [];
  const filledBuyData: Highcharts.PointOptionsObject[] = [];
  const filledSellData: Highcharts.PointOptionsObject[] = [];

  for (let i = 0; i < algorithm.data.length; i++) {
    const row = algorithm.data[i];
    const timestamp = row.state.timestamp;
    const [bestBid, bestAsk] = getBestBidAndAsk(row.state.orderDepths[symbol]);

    if (bestBid !== null) {
      bestBidData.push([timestamp, bestBid]);
    }

    if (bestAsk !== null) {
      bestAskData.push([timestamp, bestAsk]);
    }

    const orders = row.orders[symbol] ?? [];
    const submittedBuyPrice = getSubmittedOrderPrice(orders, 'BUY');
    const submittedSellPrice = getSubmittedOrderPrice(orders, 'SELL');

    if (submittedBuyPrice !== null) {
      submittedBuyData.push([timestamp, submittedBuyPrice]);
    }

    if (submittedSellPrice !== null) {
      submittedSellData.push([timestamp, submittedSellPrice]);
    }

    const nextOwnTrades = algorithm.data[i + 1]?.state.ownTrades[symbol] ?? [];
    const filledBuyPrice = getAverageFillPrice(nextOwnTrades, timestamp, 'BUY');
    const filledSellPrice = getAverageFillPrice(nextOwnTrades, timestamp, 'SELL');

    if (filledBuyPrice !== null) {
      filledBuyData.push([timestamp, filledBuyPrice]);
    }

    if (filledSellPrice !== null) {
      filledSellData.push([timestamp, filledSellPrice]);
    }
  }

  const series: Highcharts.SeriesOptionsType[] = [
    {
      type: 'line',
      name: 'Best bid',
      color: '#33cc66',
      data: bestBidData,
      lineWidth: 1.5,
      marker: { enabled: false },
      tooltip: { valueDecimals: 2 },
    },
    {
      type: 'line',
      name: 'Best ask',
      color: '#ff4d4f',
      data: bestAskData,
      lineWidth: 1.5,
      marker: { enabled: false },
      tooltip: { valueDecimals: 2 },
    },
    {
      type: 'line',
      name: 'Our buy orders',
      color: '#f5f5f5',
      data: submittedBuyData,
      lineWidth: 1.5,
      dashStyle: 'ShortDash',
      marker: { enabled: false },
      tooltip: { valueDecimals: 2 },
    },
    {
      type: 'line',
      name: 'Our sell orders',
      color: '#d9d9d9',
      data: submittedSellData,
      lineWidth: 1.5,
      dashStyle: 'ShortDash',
      marker: { enabled: false },
      tooltip: { valueDecimals: 2 },
    },
    {
      type: 'scatter',
      name: 'Our buy fills',
      color: '#00bcd4',
      data: filledBuyData,
      marker: {
        enabled: true,
        symbol: 'circle',
        radius: 2.5,
      },
      tooltip: { valueDecimals: 2 },
    },
    {
      type: 'scatter',
      name: 'Our sell fills',
      color: '#ffd166',
      data: filledSellData,
      marker: {
        enabled: true,
        symbol: 'circle',
        radius: 2.5,
      },
      tooltip: { valueDecimals: 2 },
    },
  ];

  return <Chart title={`${symbol} - Order Book`} series={series} />;
}
