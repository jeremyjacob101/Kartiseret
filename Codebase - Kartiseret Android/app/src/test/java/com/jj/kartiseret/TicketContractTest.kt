package com.jj.kartiseret

import com.google.zxing.BinaryBitmap
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import org.junit.Assert.*
import org.junit.Test
import java.net.URI

class TicketContractTest {
    @Test fun rendersScannableUtf8AdmissionWithoutChangingPayload() {
        val payload = "כניסה • 2026\nA+B %20 "
        val matrix = ticketQrMatrix(payload)
        val pixels = IntArray(matrix.width * matrix.height) { index ->
            if (matrix[index % matrix.width, index / matrix.width]) 0xff000000.toInt() else -1
        }
        val image = BinaryBitmap(HybridBinarizer(RGBLuminanceSource(matrix.width, matrix.height, pixels)))
        assertEquals(payload, QRCodeReader().decode(image).text)
    }

    @Test fun screensInvalidDatesAndPayloadsBeforeSubmission() {
        val screening = TicketScreening("Film", "Tel Aviv", "Cinema", "2028-02-29", "00:30")
        assertTrue(screening.isValid())
        assertFalse(screening.copy(screeningDate = "2026-02-29").isValid())
        assertFalse(screening.copy(screeningTime = "24:00").isValid())
        assertTrue(validTicketQr("א".repeat(1024)))
        assertFalse(validTicketQr("א".repeat(1025)))
        assertFalse(validTicketQr("bad\uFFFD"))
    }

    @Test fun accountTicketLinkRoutesNatively() {
        val url = URI("https://${BuildConfig.APP_LINK_HOST}/he/user?tab=tickets")
        assertEquals(IncomingRoute.Tickets, parseIncomingLink(url, "Jerusalem"))
    }
}
