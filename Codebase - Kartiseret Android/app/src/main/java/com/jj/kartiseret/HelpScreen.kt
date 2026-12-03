package com.jj.kartiseret

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.AccessibilityNew
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.automirrored.filled.HelpOutline
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Policy
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp

@Composable
internal fun HelpScreen(onBack: () -> Unit, openWeb: (String) -> Unit) {
    val isHebrew = LocalConfiguration.current.locales[0].language == "he"
    val prefix = if (isHebrew) "/he" else ""
    val root = BuildConfig.API_BASE_URL.trimEnd('/')
    val links = listOf(
        HelpDestination(R.string.copy_support, "/support", Icons.AutoMirrored.Filled.HelpOutline),
        HelpDestination(R.string.copy_privacy_policy, "/privacy", Icons.Default.Policy),
        HelpDestination(R.string.copy_accessibility, "/accessibility", Icons.Default.AccessibilityNew),
        HelpDestination(R.string.copy_terms_of_use, "/terms", Icons.Default.Description),
        HelpDestination(R.string.copy_credits, "/attribution", Icons.Default.Info)
    )
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ScreenHeader(stringResource(R.string.copy_help_privacy), back = onBack)
        Text(
            stringResource(R.string.copy_help_intro),
            modifier = Modifier.padding(horizontal = 18.dp, vertical = 6.dp),
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Column(Modifier.padding(horizontal = 14.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            links.forEach { destination ->
                Card(
                    onClick = { openWeb("$root$prefix${destination.path}") },
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)
                ) {
                    Row(
                        Modifier.fillMaxWidth().padding(16.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(destination.icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Spacer(Modifier.width(14.dp))
                        Text(stringResource(destination.label), modifier = Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = stringResource(R.string.copy_visit_seret_site), modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

private data class HelpDestination(val label: Int, val path: String, val icon: androidx.compose.ui.graphics.vector.ImageVector)
