package com.jj.kartiseret

import java.time.LocalDate
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class CatalogEditingTest {
    private val date = LocalDate.parse("2026-12-15")

    @Test fun promotionRequiresPairedSafeLinkAndOmitsIdOnCreate() {
        val draft = FeatureDraft.promotion(null, date).copy(title = "Launch", body = "Details")
        val payload = Json.parseToJsonElement(draft.command(null)!!.body!!).jsonObject
        assertFalse("id" in payload)
        assertEquals(JsonNull, payload["ctaHref"])
        assertNull(draft.copy(linkText = "Open").command(null))
        assertNull(draft.copy(linkText = "Open", link = "//external.example").command(null))
        assertNotNull(draft.copy(linkText = "Open", link = "/giveaway").command(null))
        assertNull(draft.copy(end = "2025-01-01").command(null))
    }

    @Test fun highlightUsesBoundedRatingAndExplicitNullLabel() {
        val draft = FeatureDraft.highlight(null, date)
        assertNull(draft.copy(priority = "11").command("1"))
        val command = draft.command("1")!!
        assertEquals("homepage-highlights", command.path)
        assertEquals(JsonNull, Json.parseToJsonElement(command.body!!).jsonObject["label"])
    }

    @Test fun manualCorrectionDoesNotCarryOverUnrelatedAlternativeMetadata() {
        val film = Movie("1","Film",2026)
        val option = Alternative("2","Option",2025)
        assertNull(correction(film, false, "0", option))
        assertNull(correction(film, false, "1", option))
        val result = Json.parseToJsonElement(correction(film, true, "3", option)!!.body!!).jsonObject
        assertEquals("comingSoon", result.getValue("mode").jsonPrimitive.content)
        assertTrue(result.getValue("isManualEntry").jsonPrimitive.boolean)
        assertFalse("selectedTitle" in result)
    }
}
