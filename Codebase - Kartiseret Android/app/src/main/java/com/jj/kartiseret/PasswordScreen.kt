package com.jj.kartiseret

import androidx.compose.ui.res.stringResource

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

internal enum class PasswordMode { REQUEST, CHANGE, SETUP, EMAIL_ACTION }

@Composable
internal fun PasswordActionScreen(action: IncomingRoute.EmailAction?, mode: PasswordMode, vm: KartiseretViewModel, initialEmail: String? = null, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var email by remember(mode, initialEmail) { mutableStateOf(initialEmail.orEmpty()) }
    var current by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirmation by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val reset = action?.reset == true
    val usesPassword = reset || mode == PasswordMode.CHANGE
    val title = when (mode) {
        PasswordMode.REQUEST -> stringResource(R.string.copy_request_password_reset)
        PasswordMode.CHANGE -> stringResource(R.string.copy_change_password)
        PasswordMode.SETUP -> stringResource(R.string.copy_add_password)
        PasswordMode.EMAIL_ACTION -> if (reset) stringResource(R.string.copy_set_a_new_password) else stringResource(R.string.copy_verify_email)
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TextButton(onClick = back, enabled = !busy) { Text(stringResource(R.string.copy_back)) }
        Text(title, style = MaterialTheme.typography.headlineSmall)
        if (done) {
            Text(when (mode) {
                PasswordMode.REQUEST -> stringResource(R.string.copy_reset_requested)
                PasswordMode.CHANGE -> stringResource(R.string.copy_password_changed)
                PasswordMode.SETUP -> stringResource(R.string.copy_password_setup_link_sent)
                PasswordMode.EMAIL_ACTION -> if (reset) stringResource(R.string.copy_password_reset) else stringResource(R.string.copy_email_verified)
            })
        } else if (mode == PasswordMode.EMAIL_ACTION && action == null) {
            Text(stringResource(R.string.copy_open_the_link_from_your_email_to_continue))
        } else {
            if (mode == PasswordMode.REQUEST || mode == PasswordMode.SETUP) {
                OutlinedTextField(email, { email = it }, label = { Text(stringResource(R.string.copy_email_address)) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    singleLine = true, enabled = !busy && mode == PasswordMode.REQUEST, modifier = Modifier.fillMaxWidth())
                if (mode == PasswordMode.SETUP) Text(stringResource(R.string.copy_if_this_account_can_receive_email_a_secure_link_is_on_its_way), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (mode == PasswordMode.CHANGE) PasswordInput(stringResource(R.string.copy_current_password), current, !busy) { current = it }
            if (usesPassword) {
                PasswordInput(stringResource(R.string.copy_new_password), password, !busy) { password = it }
                PasswordInput(stringResource(R.string.copy_confirm_password), confirmation, !busy) { confirmation = it }
            }
            val valid = when (mode) {
                PasswordMode.REQUEST -> '@' in email
                PasswordMode.CHANGE -> current.isNotBlank() && password.length >= 8 && password == confirmation
                PasswordMode.SETUP -> '@' in email
                PasswordMode.EMAIL_ACTION -> !reset || (password.length >= 8 && password == confirmation)
            }
            Button(enabled = valid && !busy, onClick = {
                busy = true
                error = null
                scope.launch {
                    try {
                        when (mode) {
                            PasswordMode.REQUEST -> vm.requestPasswordReset(email)
                            PasswordMode.CHANGE -> vm.changePassword(current, password)
                            PasswordMode.SETUP -> vm.requestPasswordReset(email)
                            PasswordMode.EMAIL_ACTION -> vm.completeEmailAction(requireNotNull(action), password)
                        }
                        done = true
                        current = ""
                        password = ""
                        confirmation = ""
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        error = (failure as? ApiException)?.message ?: "Could not complete this account request."
                    } finally {
                        busy = false
                    }
                }
            }) { Text(if (busy) stringResource(R.string.copy_working) else stringResource(if (mode == PasswordMode.SETUP) R.string.copy_email_a_setup_link else R.string.copy_continue)) }
            error?.let { Text(localizedError(it), color = MaterialTheme.colorScheme.error) }
        }
    }
}

@Composable
private fun PasswordInput(label: String, value: String, enabled: Boolean, update: (String) -> Unit) {
    OutlinedTextField(value, update, label = { Text(label) }, singleLine = true,
        enabled = enabled, modifier = Modifier.fillMaxWidth(),
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
}

@Composable
internal fun LinkedMethods(vm: KartiseretViewModel, googleEnabled: Boolean, appleEnabled: Boolean, openAppleLink: (String) -> Unit, openPassword: (String) -> Unit, email: String?) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    var methods by remember { mutableStateOf<List<LinkedSignInMethod>>(emptyList()) }
    var busy by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var pendingUnlink by remember { mutableStateOf<LinkedSignInMethod?>(null) }

    suspend fun refresh(
        errorMessage: (Exception) -> String? = { (it as? ApiException)?.message ?: "Could not update your sign-in methods." },
        operation: suspend () -> Unit = {}
    ) {
        busy = true
        error = null
        try {
            operation()
            methods = vm.linkedMethods()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = errorMessage(failure)
        } finally {
            busy = false
        }
    }

    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(vm, lifecycle) {
        lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.RESUMED) {
            if (busy && methods.isNotEmpty()) return@repeatOnLifecycle
            refresh()
        }
    }
    if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
    error?.let {
        Text(localizedError(it), color = MaterialTheme.colorScheme.error)
        TextButton(enabled = !busy, onClick = { scope.launch { refresh() } }) { Text(stringResource(R.string.copy_reload_sign_in_methods)) }
    }
    methods.forEach { method ->
        val label = when (method.providerId) {
            "credential" -> stringResource(R.string.copy_email_and_password)
            "google" -> "Google"
            "apple" -> "Apple"
            else -> method.providerId
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(label, modifier = Modifier.padding(vertical = 12.dp))
            if (method.providerId != "credential" && methods.size > 1) {
                TextButton(enabled = !busy, onClick = { pendingUnlink = method }) { Text(stringResource(R.string.copy_unlink)) }
            }
        }
    }
    if (!busy && error == null) {
        if (methods.any { it.providerId == "credential" }) {
            OutlinedButton(onClick = { openPassword("password-change") }, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.copy_change_password))
            }
        } else if (!email.isNullOrBlank()) {
            OutlinedButton(onClick = { openPassword("password-setup") }, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.copy_add_password))
            }
        } else {
            Text(stringResource(R.string.copy_add_a_verified_email_address_before_setting_up_a_password), color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    if (googleEnabled && BuildConfig.GOOGLE_WEB_CLIENT_ID.isNotBlank() && methods.none { it.providerId == "google" }) {
        OutlinedButton(enabled = !busy, onClick = {
            if (busy) return@OutlinedButton
            scope.launch { refresh(::googleSignInError) { vm.linkGoogle(requestGoogleIdToken(context)) } }
        }) { Text(stringResource(R.string.copy_link_google_account)) }
    }
    if (appleEnabled && methods.none { it.providerId == "apple" }) {
        OutlinedButton(onClick = {
            scope.launch {
                busy = true
                error = null
                try {
                    openAppleLink(vm.appleLinkAuthorizationUrl())
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    error = (failure as? ApiException)?.message ?: "Your Apple account could not be connected."
                } finally {
                    busy = false
                }
            }
        }, enabled = !busy) {
            Text(stringResource(R.string.copy_link_apple_account))
        }
    }
    pendingUnlink?.let { method ->
        AlertDialog(onDismissRequest = { pendingUnlink = null }, title = { Text(stringResource(R.string.copy_unlink_this_sign_in_method)) },
            text = { Text(stringResource(R.string.copy_use_one_of_your_remaining_sign_in_methods_to_access_kartiseret)) },
            dismissButton = { TextButton(onClick = { pendingUnlink = null }) { Text(stringResource(R.string.copy_cancel)) } },
            confirmButton = {
                TextButton(onClick = {
                    pendingUnlink = null
                    scope.launch { refresh { vm.unlinkMethod(method.id) } }
                }) { Text(stringResource(R.string.copy_unlink)) }
            })
    }
}
