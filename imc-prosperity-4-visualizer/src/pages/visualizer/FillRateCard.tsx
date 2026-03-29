import { Alert, Table, Text } from '@mantine/core';
import { ReactNode } from 'react';
import { AlgorithmDataRow, Order, ProsperitySymbol, Trade } from '../../models.ts';
import { formatNumber } from '../../utils/format.ts';
import { SimpleTable } from './SimpleTable.tsx';
import { VisualizerCard } from './VisualizerCard.tsx';

type TradeSide = 'BUY' | 'SELL';

interface FillRateSnapshot {
  symbol: ProsperitySymbol;
  side: TradeSide;
  orderQuantity: number;
  filledQuantity: number;
  filled: boolean;
}

interface FillRateSummary {
  symbol: ProsperitySymbol;
  side: TradeSide;
  orders: number;
  filledOrders: number;
  submittedQuantity: number;
  filledQuantity: number;
}

const SUBMISSION = 'SUBMISSION';

function getOrderSide(order: Order): TradeSide | null {
  if (order.quantity > 0) {
    return 'BUY';
  }

  if (order.quantity < 0) {
    return 'SELL';
  }

  return null;
}

function getOwnTradeSide(trade: Trade): TradeSide | null {
  if (trade.buyer === SUBMISSION) {
    return 'BUY';
  }

  if (trade.seller === SUBMISSION) {
    return 'SELL';
  }

  return null;
}

function getRelevantTrades(trades: Trade[], timestamp: number, side: TradeSide): Trade[] {
  return trades
    .filter(trade => trade.timestamp === timestamp && getOwnTradeSide(trade) === side)
    .map(trade => ({ ...trade }));
}

function assignFillsToOrders(orders: Order[], trades: Trade[], side: TradeSide): FillRateSnapshot[] {
  const remainingTradeQuantities = trades.map(trade => trade.quantity);
  const snapshots: FillRateSnapshot[] = [];

  for (const order of orders) {
    const orderQuantity = Math.abs(order.quantity);
    let remainingOrderQuantity = orderQuantity;
    let filledQuantity = 0;

    for (let i = 0; i < trades.length && remainingOrderQuantity > 0; i++) {
      const trade = trades[i];
      const tradeMatchesOrder =
        side === 'BUY' ? trade.price <= order.price : trade.price >= order.price;

      if (!tradeMatchesOrder || remainingTradeQuantities[i] <= 0) {
        continue;
      }

      const matchedQuantity = Math.min(remainingOrderQuantity, remainingTradeQuantities[i]);
      remainingOrderQuantity -= matchedQuantity;
      remainingTradeQuantities[i] -= matchedQuantity;
      filledQuantity += matchedQuantity;
    }

    snapshots.push({
      symbol: order.symbol,
      side,
      orderQuantity,
      filledQuantity,
      filled: filledQuantity > 0,
    });
  }

  return snapshots;
}

function buildSnapshots(rows: AlgorithmDataRow[]): FillRateSnapshot[] {
  const snapshots: FillRateSnapshot[] = [];

  // row[i].orders are submitted at timestamp t and the resulting own trades
  // appear in row[i + 1].state.ownTrades because the logger snapshots before matching.
  for (let i = 0; i < rows.length - 1; i++) {
    const currentRow = rows[i];
    const nextRow = rows[i + 1];
    const timestamp = currentRow.state.timestamp;

    for (const symbol of Object.keys(currentRow.orders).sort((a, b) => a.localeCompare(b))) {
      const symbolOrders = currentRow.orders[symbol];
      const nextOwnTrades = nextRow.state.ownTrades[symbol] ?? [];

      for (const side of ['BUY', 'SELL'] as const) {
        const sideOrders = symbolOrders.filter(order => getOrderSide(order) === side);
        if (sideOrders.length === 0) {
          continue;
        }

        const sideTrades = getRelevantTrades(nextOwnTrades, timestamp, side);
        snapshots.push(...assignFillsToOrders(sideOrders, sideTrades, side));
      }
    }
  }

  return snapshots;
}

function buildSummaryRows(snapshots: FillRateSnapshot[]): FillRateSummary[] {
  const grouped = new Map<string, FillRateSummary>();

  for (const snapshot of snapshots) {
    const key = `${snapshot.symbol}|${snapshot.side}`;
    const current = grouped.get(key) ?? {
      symbol: snapshot.symbol,
      side: snapshot.side,
      orders: 0,
      filledOrders: 0,
      submittedQuantity: 0,
      filledQuantity: 0,
    };

    current.orders += 1;
    current.filledOrders += snapshot.filled ? 1 : 0;
    current.submittedQuantity += snapshot.orderQuantity;
    current.filledQuantity += snapshot.filledQuantity;

    grouped.set(key, current);
  }

  return [...grouped.values()].sort((a, b) => {
    const symbolComparison = a.symbol.localeCompare(b.symbol);
    if (symbolComparison !== 0) {
      return symbolComparison;
    }

    return a.side.localeCompare(b.side);
  });
}

export interface FillRateCardProps {
  rows: AlgorithmDataRow[];
}

export function FillRateCard({ rows }: FillRateCardProps): ReactNode {
  const snapshots = buildSnapshots(rows);
  const summaries = buildSummaryRows(snapshots);

  const tableRows: ReactNode[] = summaries.map(summary => {
    const orderFillRate = summary.orders === 0 ? 0 : (summary.filledOrders / summary.orders) * 100;
    const quantityFillRate = summary.submittedQuantity === 0 ? 0 : (summary.filledQuantity / summary.submittedQuantity) * 100;

    return (
      <Table.Tr key={`${summary.symbol}-${summary.side}`}>
        <Table.Td>{summary.symbol}</Table.Td>
        <Table.Td>{summary.side}</Table.Td>
        <Table.Td>{formatNumber(summary.orders)}</Table.Td>
        <Table.Td>{formatNumber(summary.filledOrders)}</Table.Td>
        <Table.Td>{formatNumber(orderFillRate, 2)}%</Table.Td>
        <Table.Td>{formatNumber(summary.submittedQuantity)}</Table.Td>
        <Table.Td>{formatNumber(summary.filledQuantity)}</Table.Td>
        <Table.Td>{formatNumber(quantityFillRate, 2)}%</Table.Td>
      </Table.Tr>
    );
  });

  return (
    <VisualizerCard title="Fill Rate">
      <Alert variant="light" color="blue" mb="md">
        <Text size="sm">
          Tracks how often your submitted orders get any fill at all, and how much of your posted quantity actually
          fills. Order fill rate answers “did this order get touched?” while quantity fill rate answers “how much of my
          size traded?”
        </Text>
      </Alert>
      <SimpleTable
        label="fill rate rows"
        columns={[
          'Symbol',
          'Side',
          'Orders',
          'Filled Orders',
          'Order Fill Rate',
          'Posted Qty',
          'Filled Qty',
          'Qty Fill Rate',
        ]}
        rows={tableRows}
      />
    </VisualizerCard>
  );
}
