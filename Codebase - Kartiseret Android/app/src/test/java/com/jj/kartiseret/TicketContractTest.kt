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

    @Test fun importsMultipleQrCodesFromOneImage() {
        val first = ticketQrMatrix("admission-one")
        val second = ticketQrMatrix("admission-two")
        val gap = 64
        val width = first.width + gap + second.width
        val height = maxOf(first.height, second.height)
        val pixels = IntArray(width * height) { -1 }
        for (y in 0 until first.height) for (x in 0 until first.width) {
            if (first[x, y]) pixels[y * width + x] = 0xff000000.toInt()
        }
        for (y in 0 until second.height) for (x in 0 until second.width) {
            if (second[x, y]) pixels[y * width + first.width + gap + x] = 0xff000000.toInt()
        }
        val messages = decodeTicketQrs(RGBLuminanceSource(width, height, pixels))
        assertEquals(setOf("admission-one", "admission-two"), messages.toSet())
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

    @Test fun reminderEditsAndRemovalKeepOtherOfflineAdmissions() {
        val first = SavedTicket("first", "Screening", "Jerusalem", "Lev", "2026-12-15", "20:30",
            qrCodes = listOf(TicketAdmission("a", "one")))
        val second = first.copy(id = "second", qrCodes = listOf(TicketAdmission("b", "two")))
        val edited = listOf(first, second).withTicketChange(first.id, first.copy(reminderEnabled = true, qrCodes = emptyList()))
        assertEquals(listOf(first.copy(reminderEnabled = true), second), edited)
        assertEquals(listOf(second), edited.withTicketChange(first.id, null))
        assertThrows(IllegalArgumentException::class.java) { edited.withTicketChange(first.id, second) }
    }
}
