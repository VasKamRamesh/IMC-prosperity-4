import { Alert, Collapse, Table, Text, UnstyledButton } from '@mantine/core';
import { ReactNode } from 'react';
import { useDisclosure } from '@mantine/hooks';
import { AlgorithmDataRow, Order, ProsperitySymbol, Trade } from '../../models.ts';
import { formatNumber } from '../../utils/format.ts';
import { SimpleTable } from './SimpleTable.tsx';
import { VisualizerCard } from './VisualizerCard.tsx';

type TradeSide = 'BUY' | 'SELL';

interface MissedFlowSnapshot {
  timestamp: number;
  symbol: ProsperitySymbol;
  side: TradeSide;
  ourPrice: number;
  postedQuantity: number;
  betterMarketPrice: number;
  betterMarketQuantity: number;
  priceImprovementVsUs: number;
}

interface MissedFlowSummary {
  symbol: ProsperitySymbol;
  side: TradeSide;
  opportunities: number;
  averagePostedQuantity: number;
  totalBetterMarketQuantity: number;
  averagePriceImprovementVsUs: number;
}

function getOrderSide(order: Order): TradeSide | null {
  if (order.quantity > 0) {
    return 'BUY';
  }

  if (order.quantity < 0) {
    return 'SELL';
  }

  return null;
}

function getRelevantOrders(orders: Order[], side: TradeSide): Order[] {
  return orders.filter(order => getOrderSide(order) === side);
}

function getBetterMarketTrades(orders: Order[], marketTrades: Trade[], side: TradeSide): Trade[] {
  if (orders.length === 0) {
    return [];
  }

  if (side === 'BUY') {
    const bestOurBid = Math.max(...orders.map(order => order.price));
    return marketTrades.filter(trade => trade.price < bestOurBid);
  }

  const bestOurAsk = Math.min(...orders.map(order => order.price));
  return marketTrades.filter(trade => trade.price > bestOurAsk);
}

function getReferencePrice(orders: Order[], side: TradeSide): number {
  if (side === 'BUY') {
    return Math.max(...orders.map(order => order.price));
  }

  return Math.min(...orders.map(order => order.price));
}

function buildSnapshots(rows: AlgorithmDataRow[]): MissedFlowSnapshot[] {
  const snapshots: MissedFlowSnapshot[] = [];

  // Timing model:
  // - row[i].orders are submitted at timestamp t
  // - row[i + 1].state.marketTrades are the unmatched market trades left over
  //   after the backtester tried to fill our orders at timestamp t
  for (let i = 0; i < rows.length - 1; i++) {
    const currentRow = rows[i];
    const nextRow = rows[i + 1];
    const timestamp = currentRow.state.timestamp;

    for (const symbol of Object.keys(currentRow.orders).sort((a, b) => a.localeCompare(b))) {
      const symbolOrders = currentRow.orders[symbol];
      const nextMarketTrades = (nextRow.state.marketTrades[symbol] ?? []).filter(trade => trade.timestamp === timestamp);

      for (const side of ['BUY', 'SELL'] as const) {
        const sideOrders = getRelevantOrders(symbolOrders, side);
        if (sideOrders.length === 0) {
          continue;
        }

        const betterMarketTrades = getBetterMarketTrades(sideOrders, nextMarketTrades, side);
        if (betterMarketTrades.length === 0) {
          continue;
        }

        const ourPrice = getReferencePrice(sideOrders, side);
        const postedQuantity = sideOrders.reduce((sum, order) => sum + Math.abs(order.quantity), 0);
        const betterMarketQuantity = betterMarketTrades.reduce((sum, trade) => sum + trade.quantity, 0);
        const betterMarketPrice =
          side === 'BUY'
            ? Math.min(...betterMarketTrades.map(trade => trade.price))
            : Math.max(...betterMarketTrades.map(trade => trade.price));
        const priceImprovementVsUs =
          side === 'BUY' ? ourPrice - betterMarketPrice : betterMarketPrice - ourPrice;

        snapshots.push({
          timestamp,
          symbol,
          side,
          ourPrice,
          postedQuantity,
          betterMarketPrice,
          betterMarketQuantity,
          priceImprovementVsUs,
        });
      }
    }
  }

  return snapshots;
}

function buildSummaryRows(snapshots: MissedFlowSnapshot[]): MissedFlowSummary[] {
  const grouped = new Map<string, MissedFlowSummary>();

  for (const snapshot of snapshots) {
    const key = `${snapshot.symbol}|${snapshot.side}`;
    const current = grouped.get(key) ?? {
      symbol: snapshot.symbol,
      side: snapshot.side,
      opportunities: 0,
      averagePostedQuantity: 0,
      totalBetterMarketQuantity: 0,
      averagePriceImprovementVsUs: 0,
    };

    current.opportunities += 1;
    current.averagePostedQuantity += snapshot.postedQuantity;
    current.totalBetterMarketQuantity += snapshot.betterMarketQuantity;
    current.averagePriceImprovementVsUs += snapshot.priceImprovementVsUs;

    grouped.set(key, current);
  }

  return [...grouped.values()]
    .map(summary => ({
      ...summary,
      averagePostedQuantity: summary.averagePostedQuantity / summary.opportunities,
      averagePriceImprovementVsUs: summary.averagePriceImprovementVsUs / summary.opportunities,
    }))
    .sort((a, b) => {
      const symbolComparison = a.symbol.localeCompare(b.symbol);
      if (symbolComparison !== 0) {
        return symbolComparison;
      }

      return a.side.localeCompare(b.side);
    });
}

export interface MissedFlowCardProps {
  rows: AlgorithmDataRow[];
}

export function MissedFlowCard({ rows }: MissedFlowCardProps): ReactNode {
  const [detailsOpened, { toggle }] = useDisclosure(false);
  const snapshots = buildSnapshots(rows);
  const summaries = buildSummaryRows(snapshots);
  const detailRows: ReactNode[] = [...snapshots]
    .sort((a, b) => {
      if (b.priceImprovementVsUs !== a.priceImprovementVsUs) {
        return b.priceImprovementVsUs - a.priceImprovementVsUs;
      }

      return a.timestamp - b.timestamp;
    })
    .slice(0, 100)
    .map((snapshot, index) => (
      <Table.Tr key={`${snapshot.symbol}-${snapshot.side}-${snapshot.timestamp}-${index}`}>
        <Table.Td>{formatNumber(snapshot.timestamp)}</Table.Td>
        <Table.Td>{snapshot.symbol}</Table.Td>
        <Table.Td>{snapshot.side}</Table.Td>
        <Table.Td>{formatNumber(snapshot.ourPrice)}</Table.Td>
        <Table.Td>{formatNumber(snapshot.postedQuantity)}</Table.Td>
        <Table.Td>{formatNumber(snapshot.betterMarketPrice)}</Table.Td>
        <Table.Td>{formatNumber(snapshot.betterMarketQuantity)}</Table.Td>
        <Table.Td>{formatNumber(snapshot.priceImprovementVsUs, 2)}</Table.Td>
      </Table.Tr>
    ));

  const summaryRows: ReactNode[] = summaries.map(summary => (
    <Table.Tr key={`${summary.symbol}-${summary.side}`}>
      <Table.Td>{summary.symbol}</Table.Td>
      <Table.Td>{summary.side}</Table.Td>
      <Table.Td>{formatNumber(summary.opportunities)}</Table.Td>
      <Table.Td>{formatNumber(summary.averagePostedQuantity, 2)}</Table.Td>
      <Table.Td>{formatNumber(summary.totalBetterMarketQuantity)}</Table.Td>
      <Table.Td>{formatNumber(summary.averagePriceImprovementVsUs, 2)}</Table.Td>
    </Table.Tr>
  ));

  return (
    <VisualizerCard title="Potentially Missed Better-Priced Flow">
      <Alert variant="light" color="yellow" mb="md">
        <Text size="sm">
          Flags timestamps where market trades still printed at a strictly better price than your quote. For sells,
          that means trades above your ask. For buys, that means trades below your bid. In theory those trades should
          have preferred your order first.
        </Text>
      </Alert>
      <SimpleTable
        label="missed flow summary rows"
        columns={[
          'Symbol',
          'Side',
          'Opportunities',
          'Avg Posted Qty',
          'Better Market Qty',
          'Avg Better Price Gap',
        ]}
        rows={summaryRows}
      />
      <UnstyledButton onClick={toggle} mt="md">
        <Text size="sm" fw={600}>
          {detailsOpened ? 'Hide' : 'Show'} largest individual suspicious events
        </Text>
      </UnstyledButton>
      <Collapse in={detailsOpened}>
        <SimpleTable
          label="missed flow detail rows"
          columns={[
            'Timestamp',
            'Symbol',
            'Side',
            'Our Px',
            'Posted Qty',
            'Better Market Px',
            'Better Market Qty',
            'Better Price Gap',
          ]}
          rows={detailRows}
        />
      </Collapse>
    </VisualizerCard>
  );
}
