import { Alert, Table, Text } from '@mantine/core';
import { ReactNode } from 'react';
import { AlgorithmDataRow, ProsperitySymbol, Trade } from '../../models.ts';
import { formatNumber } from '../../utils/format.ts';
import { SimpleTable } from './SimpleTable.tsx';
import { VisualizerCard } from './VisualizerCard.tsx';

type TradeSide = 'BUY' | 'SELL';

interface FillSnapshot {
  symbol: ProsperitySymbol;
  timestamp: number;
  side: TradeSide;
  ownPrice: number;
  ownQuantity: number;
  bestOtherPrice: number | null;
  priceGapToBestOther: number | null;
  betterOtherQuantity: number;
}

interface FillSummary {
  symbol: ProsperitySymbol;
  side: TradeSide;
  fills: number;
  quantity: number;
  notional: number;
  fillsWithOtherPrints: number;
  weightedPriceGap: number;
  worseThanOtherFills: number;
  worseThanOtherQuantity: number;
}

const SUBMISSION = 'SUBMISSION';

function getTradeKey(trade: Trade): string {
  return [trade.symbol, trade.price, trade.quantity, trade.buyer, trade.seller, trade.timestamp].join('|');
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

function dedupeTrades(rows: AlgorithmDataRow[], keySelector: (row: AlgorithmDataRow) => Record<ProsperitySymbol, Trade[]>): Trade[] {
  const seen = new Set<string>();
  const trades: Trade[] = [];

  for (const row of rows) {
    for (const symbol of Object.keys(keySelector(row)).sort((a, b) => a.localeCompare(b))) {
      for (const trade of keySelector(row)[symbol]) {
        const key = getTradeKey(trade);
        if (seen.has(key)) {
          continue;
        }

        seen.add(key);
        trades.push(trade);
      }
    }
  }

  return trades;
}

function groupTradesByTimestampAndSymbol(trades: Trade[]): Map<string, Trade[]> {
  const grouped = new Map<string, Trade[]>();

  for (const trade of trades) {
    const key = `${trade.timestamp}|${trade.symbol}`;
    const current = grouped.get(key) ?? [];
    current.push(trade);
    grouped.set(key, current);
  }

  return grouped;
}

function buildSnapshots(rows: AlgorithmDataRow[]): FillSnapshot[] {
  const ownTrades = dedupeTrades(rows, row => row.state.ownTrades);
  const marketTrades = dedupeTrades(rows, row => row.state.marketTrades);
  const marketTradesByKey = groupTradesByTimestampAndSymbol(marketTrades);

  const snapshots: FillSnapshot[] = [];

  for (const trade of ownTrades) {
    const side = getOwnTradeSide(trade);
    if (side === null) {
      continue;
    }

    const marketKey = `${trade.timestamp}|${trade.symbol}`;
    const sameTimestampMarketTrades = marketTradesByKey.get(marketKey) ?? [];

    let bestOtherPrice: number | null = null;
    let betterOtherQuantity = 0;

    if (sameTimestampMarketTrades.length > 0) {
      if (side === 'BUY') {
        bestOtherPrice = Math.min(...sameTimestampMarketTrades.map(otherTrade => otherTrade.price));
        betterOtherQuantity = sameTimestampMarketTrades
          .filter(otherTrade => otherTrade.price < trade.price)
          .reduce((sum, otherTrade) => sum + otherTrade.quantity, 0);
      } else {
        bestOtherPrice = Math.max(...sameTimestampMarketTrades.map(otherTrade => otherTrade.price));
        betterOtherQuantity = sameTimestampMarketTrades
          .filter(otherTrade => otherTrade.price > trade.price)
          .reduce((sum, otherTrade) => sum + otherTrade.quantity, 0);
      }
    }

    snapshots.push({
      symbol: trade.symbol,
      timestamp: trade.timestamp,
      side,
      ownPrice: trade.price,
      ownQuantity: trade.quantity,
      bestOtherPrice,
      priceGapToBestOther:
        bestOtherPrice === null ? null : side === 'BUY' ? trade.price - bestOtherPrice : bestOtherPrice - trade.price,
      betterOtherQuantity,
    });
  }

  return snapshots;
}

function buildSummaryRows(snapshots: FillSnapshot[]): FillSummary[] {
  const grouped = new Map<string, FillSummary>();

  for (const snapshot of snapshots) {
    const key = `${snapshot.symbol}|${snapshot.side}`;
    const current = grouped.get(key) ?? {
      symbol: snapshot.symbol,
      side: snapshot.side,
      fills: 0,
      quantity: 0,
      notional: 0,
      fillsWithOtherPrints: 0,
      weightedPriceGap: 0,
      worseThanOtherFills: 0,
      worseThanOtherQuantity: 0,
    };

    current.fills += 1;
    current.quantity += snapshot.ownQuantity;
    current.notional += snapshot.ownPrice * snapshot.ownQuantity;

    if (snapshot.priceGapToBestOther !== null) {
      current.fillsWithOtherPrints += 1;
      current.weightedPriceGap += snapshot.priceGapToBestOther * snapshot.ownQuantity;
    }

    if (snapshot.betterOtherQuantity > 0) {
      current.worseThanOtherFills += 1;
      current.worseThanOtherQuantity += snapshot.ownQuantity;
    }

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

export interface FillQualityCardProps {
  rows: AlgorithmDataRow[];
}

export function FillQualityCard({ rows }: FillQualityCardProps): ReactNode {
  const snapshots = buildSnapshots(rows);
  const summaries = buildSummaryRows(snapshots);

  const tableRows: ReactNode[] = summaries.map(summary => {
    const averageFillPrice = summary.quantity === 0 ? 0 : summary.notional / summary.quantity;
    const averageGap =
      summary.quantity === 0 || summary.fillsWithOtherPrints === 0 ? null : summary.weightedPriceGap / summary.quantity;

    return (
      <Table.Tr key={`${summary.symbol}-${summary.side}`}>
        <Table.Td>{summary.symbol}</Table.Td>
        <Table.Td>{summary.side}</Table.Td>
        <Table.Td>{formatNumber(summary.fills)}</Table.Td>
        <Table.Td>{formatNumber(summary.quantity)}</Table.Td>
        <Table.Td>{formatNumber(averageFillPrice, 2)}</Table.Td>
        <Table.Td>{averageGap === null ? 'N/A' : formatNumber(averageGap, 2)}</Table.Td>
        <Table.Td>{formatNumber(summary.worseThanOtherFills)}</Table.Td>
        <Table.Td>{formatNumber(summary.worseThanOtherQuantity)}</Table.Td>
      </Table.Tr>
    );
  });

  return (
    <VisualizerCard title="Fill Quality">
      <Alert variant="light" color="blue" mb="md">
        <Text size="sm">
          Compares your fills against other market prints for the same symbol and timestamp. A positive gap means your
          fill was worse than the best external print that tick: buys paid more, sells sold lower.
        </Text>
      </Alert>
      <SimpleTable
        label="fill analysis rows"
        columns={[
          'Symbol',
          'Side',
          'Fills',
          'Qty',
          'Avg Fill Px',
          'Avg Gap vs Best Other',
          'Worse Fills',
          'Worse Qty',
        ]}
        rows={tableRows}
      />
    </VisualizerCard>
  );
}
