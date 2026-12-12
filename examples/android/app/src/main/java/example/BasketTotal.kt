package example

data class BasketLine(val unitPrice: Long, val quantity: Int)

fun basketTotal(lines: List<BasketLine>): Long =
    lines.sumOf { it.unitPrice * it.quantity }
