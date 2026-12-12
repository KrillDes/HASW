# Basket

## Money

Keep prices and totals in minor currency units. Multiply each price by its quantity before summing.

## Architecture

Keep the calculation in a pure Kotlin function. UI code reads the result and owns display formatting.
