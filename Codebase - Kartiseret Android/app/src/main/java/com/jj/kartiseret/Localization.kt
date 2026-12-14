package com.jj.kartiseret

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration

private val englishToHebrew = mapOf(
    "Next showing" to "ההקרנה הבאה",
    "Could not share this selection" to "לא ניתן לשתף את הבחירה",
    "Try again or share just the film without filters." to "נסו שוב או שתפו את הסרט ללא מסננים.",
    "Use my showtime preferences" to "שימוש בהעדפות ההקרנה שלי",
    "Use shared showtime selection" to "שימוש בבחירת ההקרנה ששותפה",
    "Cancel ticket alert" to "ביטול התראת כרטיסים",
    "View showtimes" to "לצפייה בהקרנות",
    "Stop watching release date" to "הפסקת מעקב אחר תאריך היציאה",
    "Retry loading ticket alert" to "טעינה חוזרת של התראת הכרטיסים",

    "Win 2 movie tickets! Enter our launch giveaway" to "זכו בזוג כרטיסים לקולנוע! השתתפו בהגרלת ההשקה",
    "Sci-Fi" to "מדע בדיוני",
    "Kids" to "ילדים",
    "Marvel" to "מארוול",
    "Tickets on sale" to "כרטיסים למכירה",
    "On the horizon" to "בקרוב בקולנוע",
    "Back on the big screen" to "שוב על המסך הגדול",

    "This Kartiseret link is available on the website." to "הקישור הזה של כרטיסרט זמין באתר.",
    "Back" to "חזרה",
    "Clear search" to "ניקוי החיפוש",
    "Find your next\nnight at the movies." to "מצאו את הסרט הבא\nלערב בקולנוע.",
    "Searching films…" to "מחפשים סרטים…",
    "No films found" to "לא נמצאו סרטים",
    "Try a different title. Online search starts after two characters." to "נסו שם אחר. החיפוש המקוון מתחיל אחרי שתי אותיות.",
    "Finding films…" to "מחפשים סרטים…",
    "No movies available" to "אין סרטים זמינים",
    "Pull to refresh the catalogs." to "משכו למטה כדי לרענן את הקטלוגים.",
    "Coming Soon" to "בקרוב",
    "Upcoming cinema releases" to "סרטים שעומדים לעלות בקולנוע",
    "Now Playing" to "מוצגים כעת",
    "Films currently in cinemas" to "סרטים שמוצגים עכשיו בקולנוע",
    "The catalog is empty." to "הקטלוג ריק.",
    "Try another title or year." to "נסו שם סרט או שנה אחרים.",
    "Loading film details…" to "טוענים את פרטי הסרט…",
    "No showtimes listed" to "לא מופיעות הקרנות",
    "Try another day or city." to "נסו יום או עיר אחרים.",
    "Two-week cinema schedule" to "לוח הקרנות לשבועיים",
    "No screenings listed" to "לא מופיעות הקרנות",
    "Choose another date or city." to "בחרו תאריך או עיר אחרים.",
    "Film" to "סרט",
    "Loading cinema details…" to "טוענים את פרטי בית הקולנוע…",
    "Your account and preferences" to "החשבון וההעדפות שלך",
    "No network access and no account registrations" to "אין חיבור לרשת ואין צורך ברישום חשבון",
    "Choose your cinema city" to "בחרו את עיר הקולנוע שלכם",
    "Import and open saved admissions" to "ייבוא ופתיחת כרטיסי כניסה שמורים",
    "City, ratings, showtime filters, and film display" to "עיר, דירוגים, מסנני הקרנות ותצוגת סרטים",
    "Password, sign-in methods, and account deletion" to "סיסמה, שיטות כניסה ומחיקת חשבון",
    "Syncs with your Kartiseret account" to "מסונכרן עם חשבון כרטיסרט",
    "Used for showtimes and ticket alerts" to "משמשת להצגת הקרנות והתראות כרטיסים",
    "Choose the rating sources shown on film cards" to "בחרו אילו מקורות דירוג יוצגו בכרטיסי הסרטים",
    "Hide films from earlier release years in New Releases" to "הסתרת סרטים משנים קודמות בקטלוג הסרטים החדשים",
    "Choose the accent used across Kartiseret" to "בחרו את צבע ההדגשה בכרטיסרט",
    "Filters apply to showtimes on this device and your account" to "המסננים חלים על ההקרנות במכשיר הזה ובחשבון שלכם",
    "Hide venues from the showtimes and cinematheque lists" to "הסתרת בתי קולנוע מרשימות ההקרנות והסינמטקים",
    "Hide a title or backdrop when it needs correction" to "הסתרת שם סרט או תמונת רקע כשצריך לתקן אותם",
    "Show title" to "הצגת שם הסרט",
    "Hide title" to "הסתרת שם הסרט",
    "Show art" to "הצגת תמונה",
    "Hide art" to "הסתרת תמונה",
    "Remove rule" to "הסרת הכלל",
    "Choose how to receive movie alerts" to "בחרו כיצד לקבל התראות על סרטים",
    "Film alerts follow this city list unless a film overrides it" to "התראות סרטים משתמשות ברשימת הערים הזו, אלא אם הוגדר חריג לסרט",
    "No ticket alerts" to "אין התראות כרטיסים",
    "Open a film and add an alert when you want to see it." to "פתחו סרט והוסיפו התראה כשתרצו לצפות בו.",
    "Applies to ticket and release alerts across your devices" to "חל על התראות כרטיסים ותאריכי יציאה בכל המכשירים שלכם",
    "Email when a release date changes" to "שליחת אימייל כשמועד היציאה משתנה",
    "Sync a watchlist or public list" to "סנכרון רשימת צפייה או רשימה ציבורית",
    "No films watched" to "לא נוספו סרטים למעקב",
    "Open a Coming Soon film and add a release date watch." to "פתחו סרט שבקרוב והוסיפו מעקב אחר תאריך היציאה.",
    "No sources added" to "לא נוספו מקורות",
    "Films matched to the catalogs appear in Coming Soon watches." to "סרטים שנמצאו בקטלוג יופיעו ברשימת המעקב אחר סרטים שבקרוב.",
    "Sign-in methods and account access" to "שיטות כניסה וגישה לחשבון",
    "Use the same account you use on seret.site" to "השתמשו באותו חשבון כמו באתר seret.site",
    "This removes your Kartiseret account and saved account data" to "הפעולה תסיר את חשבון כרטיסרט ואת הנתונים השמורים בו",
    "Confirmation required" to "נדרש אישור",
    "Deleting your Kartiseret account is permanent" to "מחיקת חשבון כרטיסרט היא לצמיתות",
    "External links are disabled in offline fixture mode." to "קישורים חיצוניים מושבתים במצב הדגמה ללא חיבור.",
    "No browser is available to open this link." to "לא נמצא דפדפן לפתיחת הקישור.",
    "The reminder was saved, but this device could not schedule it. Refresh My Tickets to retry." to "התזכורת נשמרה, אך המכשיר לא הצליח לתזמן אותה. רעננו את הכרטיסים שלי כדי לנסות שוב.",
    "Ticket reminders could not be scheduled on this device." to "לא ניתן לתזמן תזכורות לכרטיסים במכשיר הזה.",
    "Your Apple account could not be connected." to "לא ניתן לחבר את חשבון Apple.",
    "Sign in again before connecting a sign-in method." to "התחברו מחדש לפני חיבור אמצעי כניסה.",
    "External artwork" to "תמונת סרט",
    "Alert me when tickets are available" to "עדכנו אותי כשהכרטיסים יהיו זמינים",
    "Sign in to create a ticket alert" to "היכנסו כדי ליצור התראת כרטיסים",
    "Watch release date" to "מעקב אחר תאריך היציאה",
    "Sign in to watch release date" to "היכנסו כדי לעקוב אחר תאריך היציאה",
    "Account created." to "החשבון נוצר.",
    "Check your email to verify your account, then sign in." to "פתחו את האימייל לאימות החשבון ואז היכנסו.",
    "Could not sign in." to "לא ניתן להתחבר.",
    "Google sign-in needs a web client ID configured for this build." to "כדי להתחבר עם Google צריך להגדיר מזהה לקוח Web עבור גרסה זו.",
    "Google sign-in failed." to "ההתחברות עם Google נכשלה.",
    "Google sign-in was cancelled or unavailable." to "ההתחברות עם Google בוטלה או אינה זמינה.",
    "IMDb" to "IMDb",
    "RT audience" to "קהל RT",
    "RT critics" to "מבקרי RT",
    "Letterboxd" to "Letterboxd",
    "TMDb" to "TMDb",
    "Show type" to "סוג הקרנה",
    "Format" to "פורמט",
    "Technology" to "טכנולוגיה",
    "Dub language" to "שפת דיבוב",
    "Filter screenings" to "סינון הקרנות",
    "All Showtimes" to "כל ההקרנות",
    "Previous day" to "היום הקודם",
    "Next day" to "היום הבא",
    "Film details" to "פרטי הסרט",
    "Booking link" to "קישור להזמנת כרטיסים",
    "Cinema details" to "פרטי בית הקולנוע",
    "Share film" to "שיתוף הסרט",
    "Add source" to "הוספת מקור",
    "Watching release date" to "מעקב אחר תאריך היציאה",
    "Waiting for tickets" to "ממתינים לכרטיסים",
    "Hidden" to "מוסתר",
    "Visible" to "מוצג",
    "min" to "דקות",
    "Share Kartiseret film" to "שיתוף סרט בכרטיסרט",
    "Afula" to "עפולה",
    "Ashdod" to "אשדוד",
    "Ashkelon" to "אשקלון",
    "Ayalon" to "איילון",
    "Bat Yam" to "בת ים",
    "Beer Sheva" to "באר שבע",
    "Carmiel" to "כרמיאל",
    "Chadera" to "חדרה",
    "Even Yehuda" to "אבן יהודה",
    "Givatayim" to "גבעתיים",
    "Glilot" to "גלילות",
    "Haifa" to "חיפה",
    "Herziliya" to "הרצליה",
    "Jerusalem" to "ירושלים",
    "Kfar Saba" to "כפר סבא",
    "Kiryat Bialik" to "קריית ביאליק",
    "Kiryat Ono" to "קריית אונו",
    "Modiin" to "מודיעין",
    "Nahariya" to "נהריה",
    "Netanya" to "נתניה",
    "Omer" to "עומר",
    "Petach Tikvah" to "פתח תקווה",
    "Raanana" to "רעננה",
    "Ramat Hasharon" to "רמת השרון",
    "Rehovot" to "רחובות",
    "Rishon Letzion" to "ראשון לציון",
    "Tel Aviv" to "תל אביב",
    "Zichron Yaakov" to "זכרון יעקב",
    "Holon" to "חולון",
    "Regular" to "רגילה",
    "Premium" to "פרימיום",
    "Not Just Cinema" to "לא רק קולנוע",
    "Upgrade" to "משודרגת",
    "Prime" to "פריים",
    "Lounge" to "לאונג׳",
    "VIP" to "VIP",
    "VIP Light" to "VIP לייט",
    "Standard" to "רגילה",
    "Original" to "מקורית",
    "Hebrew" to "עברית",
    "French" to "צרפתית",
    "Audio language" to "שפת שמע",
    "Alert sent" to "ההתראה נשלחה",
    "Featured" to "מומלץ",
    "Choose on map" to "בחירה במפה",
    "Use my location" to "שימוש במיקום שלי",
    "Your location is unavailable. You can still choose a city." to "המיקום אינו זמין. עדיין אפשר לבחור עיר.",
    "Search cities" to "חיפוש ערים",
    "Close" to "סגירה",
    "Cinema map" to "מפת בתי הקולנוע",
    "The cinema map is not configured for this build." to "מפת בתי הקולנוע אינה מוגדרת בגרסה הזו.",
    "External link was blocked." to "הקישור החיצוני נחסם.",
    "Could not complete the ticket request." to "לא ניתן להשלים את בקשת הכרטיס.",
    "This booking is too large to add to Google Wallet at once. Add each admission separately." to "ההזמנה גדולה מדי להוספה ל-Google Wallet בבת אחת. הוסיפו כל כרטיס בנפרד."
)

internal fun translateHebrewCopy(value: String): String = when {
    value.matches(Regex("\\d+ active alerts")) -> "${value.substringBefore(' ')} התראות פעילות"
    value.matches(Regex("\\d+ films watched")) -> "${value.substringBefore(' ')} סרטים במעקב"
    value.matches(Regex("\\d+ lists connected")) -> "${value.substringBefore(' ')} רשימות מחוברות"
    value.matches(Regex("RT audience \\d+%")) -> "קהל RT ${value.substringAfterLast(' ')}"
    value.matches(Regex("RT critics \\d+%")) -> "מבקרי RT ${value.substringAfterLast(' ')}"
    value.matches(Regex(".+ min")) -> "${value.removeSuffix(" min")} דקות"
    value.startsWith("You are signed in as ") -> "התחברתם לחשבון ${value.removePrefix("You are signed in as ").removeSuffix(".")}."
    value.startsWith("Release date · ") -> "תאריך יציאה · ${value.removePrefix("Release date · ")}"
    value.startsWith("Choose this city: ") -> "בחירת העיר ${value.removePrefix("Choose this city: ")}"
    value.startsWith("Film ") -> "סרט ${value.removePrefix("Film ")}"
    value.startsWith("Open ") && value.endsWith(" artwork") -> "תמונת הסרט ${value.removePrefix("Open ").removeSuffix(" artwork")}"
    value.endsWith(" artwork") -> "תמונת הסרט ${value.removeSuffix(" artwork")}"
    value.startsWith("Open ") -> "פתיחת ${value.removePrefix("Open ")}"
    else -> englishToHebrew[value] ?: iosHebrewCopy[value] ?: value
}

@Composable
internal fun localizedCopy(value: String): String =
    if (LocalConfiguration.current.locales[0].language == "he") translateHebrewCopy(value) else value

internal fun localizedCopy(context: android.content.Context, value: String): String =
    if (context.resources.configuration.locales[0].language == "he") translateHebrewCopy(value) else value

@Composable
internal fun localizedError(value: String): String {
    if (LocalConfiguration.current.locales[0].language != "he") return value
    val translated = translateHebrewCopy(value)
    if (translated != value || value.none(Char::isLetter)) return translated
    if (value.any { it in '\u0590'..'\u05ff' }) return value
    return "אירעה שגיאה. נסו שוב."
}
