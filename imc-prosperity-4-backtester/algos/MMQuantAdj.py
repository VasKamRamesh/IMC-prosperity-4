import json
from typing import Any

from datamodel import Listing, Observation, Order, OrderDepth, ProsperityEncoder, Symbol, Trade, TradingState


class Logger:
    def __init__(self) -> None:
        self.logs = ""
        self.max_log_length = 3750

    def print(self, *objects: Any, sep: str = " ", end: str = "\n") -> None:
        self.logs += sep.join(map(str, objects)) + end

    def flush(self, state: TradingState, orders: dict[Symbol, list[Order]], conversions: int, trader_data: str) -> None:
        base_length = len(
            self.to_json(
                [
                    self.compress_state(state, ""),
                    self.compress_orders(orders),
                    conversions,
                    "",
                    "",
                ]
            )
        )

        # We truncate state.traderData, trader_data, and self.logs to the same max. length to fit the log limit
        max_item_length = (self.max_log_length - base_length) // 3

        print(
            self.to_json(
                [
                    self.compress_state(state, self.truncate(state.traderData, max_item_length)),
                    self.compress_orders(orders),
                    conversions,
                    self.truncate(trader_data, max_item_length),
                    self.truncate(self.logs, max_item_length),
                ]
            )
        )

        self.logs = ""

    def compress_state(self, state: TradingState, trader_data: str) -> list[Any]:
        return [
            state.timestamp,
            trader_data,
            self.compress_listings(state.listings),
            self.compress_order_depths(state.order_depths),
            self.compress_trades(state.own_trades),
            self.compress_trades(state.market_trades),
            state.position,
            self.compress_observations(state.observations),
        ]

    def compress_listings(self, listings: dict[Symbol, Listing]) -> list[list[Any]]:
        compressed = []
        for listing in listings.values():
            compressed.append([listing.symbol, listing.product, listing.denomination])

        return compressed

    def compress_order_depths(self, order_depths: dict[Symbol, OrderDepth]) -> dict[Symbol, list[Any]]:
        compressed = {}
        for symbol, order_depth in order_depths.items():
            compressed[symbol] = [order_depth.buy_orders, order_depth.sell_orders]

        return compressed

    def compress_trades(self, trades: dict[Symbol, list[Trade]]) -> list[list[Any]]:
        compressed = []
        for arr in trades.values():
            for trade in arr:
                compressed.append(
                    [
                        trade.symbol,
                        trade.price,
                        trade.quantity,
                        trade.buyer,
                        trade.seller,
                        trade.timestamp,
                    ]
                )

        return compressed

    def compress_observations(self, observations: Observation) -> list[Any]:
        conversion_observations = {}
        for product, observation in observations.conversionObservations.items():
            conversion_observations[product] = [
                observation.bidPrice,
                observation.askPrice,
                observation.transportFees,
                observation.exportTariff,
                observation.importTariff,
                observation.sugarPrice,
                observation.sunlightIndex,
            ]

        return [observations.plainValueObservations, conversion_observations]

    def compress_orders(self, orders: dict[Symbol, list[Order]]) -> list[list[Any]]:
        compressed = []
        for arr in orders.values():
            for order in arr:
                compressed.append([order.symbol, order.price, order.quantity])

        return compressed

    def to_json(self, value: Any) -> str:
        return json.dumps(value, cls=ProsperityEncoder, separators=(",", ":"))

    def truncate(self, value: str, max_length: int) -> str:
        lo, hi = 0, min(len(value), max_length)
        out = ""

        while lo <= hi:
            mid = (lo + hi) // 2

            candidate = value[:mid]
            if len(candidate) < len(value):
                candidate += "..."

            encoded_candidate = json.dumps(candidate)

            if len(encoded_candidate) <= max_length:
                out = candidate
                lo = mid + 1
            else:
                hi = mid - 1

        return out


logger = Logger()

POSITION_LIMITS = {
    "EMERALDS": 80,
    "TOMATOES": 80,
}

DEFAULT_ORDER_SIZE = 7
FAIR_VALUE_EMERALDS = 10_000
PRICE_IMPROVEMENT = 1
INV_STRENGTH = 1

"""
Strategy:
1. Market make one tick better than the current best bid and best ask.
2. For EMERALDS, treat 10_000 as a fair value and aggressively trade through
   any obviously favorable prices:
   - buy asks below fair value
   - sell bids above fair value
   - at exactly fair value, only trade in the direction that reduces inventory

Results: lots of risk from holding capital --> need to keep volume low, sell on fair values
"""
class Trader:
    def _position_limit(self, product: Symbol) -> int:
        return POSITION_LIMITS.get(product, 0)

    def _remaining_capacity(self, position: int, position_limit: int) -> tuple[int, int]:
        buy_capacity = max(0, position_limit - position)
        sell_capacity = max(0, position_limit + position)
        return buy_capacity, sell_capacity

    def _best_prices(self, order_depth: OrderDepth) -> tuple[int | None, int | None]:
        best_bid = max(order_depth.buy_orders) if order_depth.buy_orders else None
        best_ask = min(order_depth.sell_orders) if order_depth.sell_orders else None
        return best_bid, best_ask

    def _average_fill_volume(self, trades: list[Trade]) -> float:
        if not trades:
            return 0.0

        total_filled = sum(abs(trade.quantity) for trade in trades)
        return total_filled / len(trades)

    def _take_emeralds_fair_value_orders(
        self,
        product: Symbol,
        order_depth: OrderDepth,
        orders: list[Order],
        position: int,
        buy_capacity: int,
        sell_capacity: int,
    ) -> tuple[int, int, int]:
        # Fair-value taking logic:
        # - below 10_000 we want to buy
        # - above 10_000 we want to sell
        # - at exactly 10_000 we only trade if it reduces inventory
        for ask_price in sorted(order_depth.sell_orders):
            ask_quantity_available = -order_depth.sell_orders[ask_price]
            should_buy = ask_price < FAIR_VALUE_EMERALDS or (
                ask_price == FAIR_VALUE_EMERALDS and position < 0
            )

            if not should_buy or buy_capacity <= 0:
                continue

            quantity_to_buy = min(ask_quantity_available, buy_capacity)
            if quantity_to_buy > 0:
                orders.append(Order(product, ask_price, quantity_to_buy))
                buy_capacity -= quantity_to_buy
                position += quantity_to_buy

        for bid_price in sorted(order_depth.buy_orders, reverse=True):
            bid_quantity_available = order_depth.buy_orders[bid_price]
            should_sell = bid_price > FAIR_VALUE_EMERALDS or (
                bid_price == FAIR_VALUE_EMERALDS and position > 0
            )

            if not should_sell or sell_capacity <= 0:
                continue

            quantity_to_sell = min(bid_quantity_available, sell_capacity)
            if quantity_to_sell > 0:
                orders.append(Order(product, bid_price, -quantity_to_sell))
                sell_capacity -= quantity_to_sell
                position -= quantity_to_sell

        return position, buy_capacity, sell_capacity

    """
    Adjust quantity to reduce holding risk --> we want to stay near 0 positionally
    """
    def _quantity_adjuster(product: str, isAsk: bool, quantity: int, state: TradingState): 
        inv = state.position[product] / POSITION_LIMITS[product] 
        
        

    def _add_passive_market_making_orders(
        self,
        product: Symbol,
        orders: list[Order],
        best_bid: int | None,
        best_ask: int | None,
        buy_capacity: int,
        sell_capacity: int,
        state: TradingState
    ) -> tuple[int, int]:
        bid_quantity = min(DEFAULT_ORDER_SIZE, buy_capacity)
        ask_quantity = min(DEFAULT_ORDER_SIZE, sell_capacity)

        if best_bid is not None and bid_quantity > 0:
            orders.append(Order(product, best_bid + PRICE_IMPROVEMENT, bid_quantity))

        if best_ask is not None and ask_quantity > 0:
            orders.append(Order(product, best_ask - PRICE_IMPROVEMENT, -ask_quantity))

        return bid_quantity, ask_quantity

    def _log_product_state(
        self,
        state: TradingState,
        product: Symbol,
        position: int,
        best_bid: int | None,
        best_ask: int | None,
        bid_quantity: int,
        ask_quantity: int,
    ) -> None:
        previous_fills = state.own_trades.get(product, [])
        average_fill_volume = self._average_fill_volume(previous_fills)

        logger.print(
            f"{product}: pos={position}, best_bid={best_bid}, best_ask={best_ask}, "
            f"bid_qty={bid_quantity}, ask_qty={ask_quantity}, "
            f"prev_avg_fill_volume={average_fill_volume:.2f}"
        )

    def _build_orders_for_product(self, state: TradingState, product: Symbol, order_depth: OrderDepth) -> list[Order]:
        orders: list[Order] = []
        position_limit = self._position_limit(product)
        position = state.position.get(product, 0)
        buy_capacity, sell_capacity = self._remaining_capacity(position, position_limit)
        best_bid, best_ask = self._best_prices(order_depth)

        if product == "EMERALDS":
            position, buy_capacity, sell_capacity = self._take_emeralds_fair_value_orders(
                product,
                order_depth,
                orders,
                position,
                buy_capacity,
                sell_capacity,
            )

        bid_quantity, ask_quantity = self._add_passive_market_making_orders(
            product,
            orders,
            best_bid,
            best_ask,
            buy_capacity,
            sell_capacity,
        )

        self._log_product_state(
            state,
            product,
            position,
            best_bid,
            best_ask,
            bid_quantity,
            ask_quantity,
        )

        return orders

    def run(self, state: TradingState) -> tuple[dict[Symbol, list[Order]], int, str]:
        result: dict[Symbol, list[Order]] = {}
        conversions = 0
        trader_data = ""

        for product, order_depth in state.order_depths.items():
            result[product] = self._build_orders_for_product(state, product, order_depth)

        logger.flush(state, result, conversions, trader_data)
        return result, conversions, trader_data
