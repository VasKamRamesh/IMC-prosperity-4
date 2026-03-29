from datamodel import OrderDepth, UserId, TradingState, Order
from typing import List
import string

"""
Strategy: Buy cheapest sell order until we've reached position limit for each product
"""

POSITION_LIMITS = {
    "EMERALDS": 80,
    "TOMATOES": 80,
}

class Trader:
    def run(self, state: TradingState):
        print("traderData: " + state.traderData)
        print("Observations: " + str(state.observations))

        orders: dict[str, list[Order]] = {}

        # keep buying cheapest until our positions are 80
        for product in state.order_depths:
            orders[product] = []

            position = state.position.get(product, 0)
            sell_orders = state.order_depths[product].sell_orders

            if position < POSITION_LIMITS[product] and sell_orders:
                best_ask, best_ask_quantity = list(sell_orders.items())[0]

                remaining = POSITION_LIMITS[product] - position
                quantity_to_buy = min(-best_ask_quantity, remaining)

                if quantity_to_buy > 0:
                    orders[product].append(Order(product, best_ask, quantity_to_buy))

        # String value holding Trader state data required. 
        # It will be delivered as TradingState.traderData on next execution.
        # capped at 50,000 characters
        traderData = "DATA_FOR_NEXT_ITER"
        conversions = 0

        return orders, conversions, traderData