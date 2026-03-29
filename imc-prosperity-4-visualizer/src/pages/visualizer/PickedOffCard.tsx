import { Alert, Collapse, Table, Text, UnstyledButton } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { ReactNode } from 'react';
import { ActivityLogRow, AlgorithmDataRow, ProsperitySymbol, Trade } from '../../models.ts';
import { formatNumber } from '../../utils/format.ts';
import { SimpleTable } from './SimpleTable.tsx';
import { VisualizerCard } from './VisualizerCard.tsx';

type TradeSide = 'BUY' | 'SELL';

interface PickedOffSnapshot {
  timestamp: number;
  symbol: ProsperitySymbol;
  side: TradeSide;
  fillPrice: number;
  nextMarketMidPrice: number;
  quantity: number;
  pickedOffGap: number;
  pickedOffLoss: number;
}

interface PickedOffSummary {
  symbol: ProsperitySymbol;
  side: TradeSide;
  fills: number;
  quantity: number;
  averageFillPrice: number;
  averageNextMarketMidPrice: number;
  averagePickedOffGap: number;
  totalPickedOffLoss: number;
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

function dedupeOwnTrades(rows: AlgorithmDataRow[]): Trade[] {
  const seen = new Set<string>();
  const trades: Trade[] = [];

  for (const row of rows) {
    for (const symbol of Object.keys(row.state.ownTrades).sort((a, b) => a.localeCompare(b))) {
      for (const trade of row.state.ownTrades[symbol]) {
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

function buildNextMidPriceMap(activityLogs: ActivityLogRow[]): Map<string, number> {
  const rowsBySymbol = new Map<string, ActivityLogRow[]>();

  for (const row of activityLogs) {
    const current = rowsBySymbol.get(row.product) ?? [];
    current.push(row);
    rowsBySymbol.set(row.product, current);
  }

  const nextMidPrices = new Map<string, number>();

  for (const [symbol, rows] of rowsBySymbol.entries()) {
    rows.sort((a, b) => a.timestamp - b.timestamp);

    for (let i = 0; i < rows.length - 1; i++) {
      nextMidPrices.set(`${rows[i].timestamp}|${symbol}`, rows[i + 1].midPrice);
    }
  }

  return nextMidPrices;
}

function buildSnapshots(rows: AlgorithmDataRow[], activityLogs: ActivityLogRow[]): PickedOffSnapshot[] {
  const ownTrades = dedupeOwnTrades(rows);
  const nextMidPrices = buildNextMidPriceMap(activityLogs);

  const snapshots: PickedOffSnapshot[] = [];

  for (const trade of ownTrades) {
    const side = getOwnTradeSide(trade);
    if (side === null) {
      continue;
    }

    const nextMarketMidPrice = nextMidPrices.get(`${trade.timestamp}|${trade.symbol}`);
    if (nextMarketMidPrice === undefined) {
      continue;
    }

    // Actual "picked off" / adverse-selection logic:
    // compare the fill to the NEXT market mid, not the same-timestamp mid.
    // If the next mid moves against our fill, that fill was stale.
    const rawGap = side === 'BUY' ? trade.price - nextMarketMidPrice : nextMarketMidPrice - trade.price;
    const pickedOffGap = Math.max(0, rawGap);
    const pickedOffLoss = pickedOffGap * trade.quantity;

    if (pickedOffLoss <= 0) {
      continue;
    }

    snapshots.push({
      timestamp: trade.timestamp,
      symbol: trade.symbol,
      side,
      fillPrice: trade.price,
      nextMarketMidPrice,
      quantity: trade.quantity,
      pickedOffGap,
      pickedOffLoss,
    });
  }

  return snapshots;
}

function buildSummaryRows(snapshots: PickedOffSnapshot[]): PickedOffSummary[] {
  const grouped = new Map<string, PickedOffSummary>();

  for (const snapshot of snapshots) {
    const key = `${snapshot.symbol}|${snapshot.side}`;
    const current = grouped.get(key) ?? {
      symbol: snapshot.symbol,
      side: snapshot.side,
      fills: 0,
      quantity: 0,
      averageFillPrice: 0,
      averageNextMarketMidPrice: 0,
      averagePickedOffGap: 0,
      totalPickedOffLoss: 0,
    };

    current.fills += 1;
    current.quantity += snapshot.quantity;
    current.averageFillPrice += snapshot.fillPrice * snapshot.quantity;
    current.averageNextMarketMidPrice += snapshot.nextMarketMidPrice * snapshot.quantity;
    current.averagePickedOffGap += snapshot.pickedOffGap * snapshot.quantity;
    current.totalPickedOffLoss += snapshot.pickedOffLoss;

    grouped.set(key, current);
  }

  return [...grouped.values()]
    .map(summary => ({
      ...summary,
      averageFillPrice: summary.quantity === 0 ? 0 : summary.averageFillPrice / summary.quantity,
      averageNextMarketMidPrice: summary.quantity === 0 ? 0 : summary.averageNextMarketMidPrice / summary.quantity,
      averagePickedOffGap: summary.quantity === 0 ? 0 : summary.averagePickedOffGap / summary.quantity,
    }))
    .sort((a, b) => {
      const symbolComparison = a.symbol.localeCompare(b.symbol);
      if (symbolComparison !== 0) {
        return symbolComparison;
      }

      return a.side.localeCompare(b.side);
    });
}

export interface PickedOffCardProps {
  rows: AlgorithmDataRow[];
  activityLogs: ActivityLogRow[];
}

export function PickedOffCard({ rows, activityLogs }: PickedOffCardProps): ReactNode {
  const [detailsOpened, { toggle }] = useDisclosure(false);
  const snapshots = buildSnapshots(rows, activityLogs);
  const summaries = buildSummaryRows(snapshots);

  const summaryRows: ReactNode[] = summaries.map(summary => (
    <Table.Tr key={`${summary.symbol}-${summary.side}`}>
      <Table.Td>{summary.symbol}</Table.Td>
      <Table.Td>{summary.side}</Table.Td>
      <Table.Td>{formatNumber(summary.fills)}</Table.Td>
      <Table.Td>{formatNumber(summary.quantity)}</Table.Td>
      <Table.Td>{formatNumber(summary.averageFillPrice, 2)}</Table.Td>
      <Table.Td>{formatNumber(summary.averageNextMarketMidPrice, 2)}</Table.Td>
      <Table.Td>{formatNumber(summary.averagePickedOffGap, 2)}</Table.Td>
      <Table.Td>{formatNumber(summary.totalPickedOffLoss, 2)}</Table.Td>
    </Table.Tr>
  ));

  const detailRows: ReactNode[] = [...snapshots]
    .sort((a, b) => {
      if (b.pickedOffLoss !== a.pickedOffLoss) {
        return b.pickedOffLoss - a.pickedOffLoss;
      }

      return a.timestamp - b.timestamp;
    })
    .slice(0, 100)
    .map((snapshot, index) => (
      <Table.Tr key={`${snapshot.symbol}-${snapshot.side}-${snapshot.timestamp}-${index}`}>
        <Table.Td>{formatNumber(snapshot.timestamp)}</Table.Td>
        <Table.Td>{snapshot.symbol}</Table.Td>
        <Table.Td>{snapshot.side}</Table.Td>
        <Table.Td>{formatNumber(snapshot.fillPrice)}</Table.Td>
        <Table.Td>{formatNumber(snapshot.nextMarketMidPrice)}</Table.Td>
        <Table.Td>{formatNumber(snapshot.quantity)}</Table.Td>
        <Table.Td>{formatNumber(snapshot.pickedOffGap, 2)}</Table.Td>
        <Table.Td>{formatNumber(snapshot.pickedOffLoss, 2)}</Table.Td>
      </Table.Tr>
    ));

  return (
    <VisualizerCard title="Picked Off By Price Jump">
      <Alert variant="light" color="red" mb="md">
        <Text size="sm">
          Measures adverse selection after your fill. For buys, this counts how much lower the next market mid was than
          your fill price. For sells, it counts how much higher the next market mid was than your fill price. This is
          closer to the standard market-making meaning of getting picked off.
        </Text>
      </Alert>
      <SimpleTable
        label="picked off summary rows"
        columns={[
          'Symbol',
          'Side',
          'Fills',
          'Qty',
          'Avg Fill Px',
          'Avg Next Mid',
          'Avg Picked-Off Gap',
          'Total Picked-Off Loss',
        ]}
        rows={summaryRows}
      />
      <UnstyledButton onClick={toggle} mt="md">
        <Text size="sm" fw={600}>
          {detailsOpened ? 'Hide' : 'Show'} largest picked-off events
        </Text>
      </UnstyledButton>
      <Collapse in={detailsOpened}>
        <SimpleTable
          label="picked off detail rows"
          columns={[
            'Timestamp',
            'Symbol',
            'Side',
            'Fill Px',
            'Next Mid',
            'Qty',
            'Picked-Off Gap',
            'Picked-Off Loss',
          ]}
          rows={detailRows}
        />
      </Collapse>
    </VisualizerCard>
  );
}
