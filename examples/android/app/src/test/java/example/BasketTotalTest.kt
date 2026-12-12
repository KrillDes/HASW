package example

import org.junit.Assert.assertEquals
import org.junit.Test

class BasketTotalTest {
    @Test
    fun sumsPricesInMinorUnits() {
        assertEquals(348L, basketTotal(listOf(BasketLine(99, 2), BasketLine(150, 1))))
    }
}
