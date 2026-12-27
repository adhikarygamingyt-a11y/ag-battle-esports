package com.agbattle.app.ui.screens

import android.app.Activity
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialException
import com.agbattle.app.BuildConfig
import com.agbattle.app.R
import com.agbattle.app.data.AGBattleRepository
import com.agbattle.app.data.FirebaseProvider
import com.agbattle.app.ui.theme.AGBattleColors
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.auth.GoogleAuthProvider
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

@Composable
fun AuthScreen(
    activity: Activity,
    repository: AGBattleRepository,
    googleEnabled: Boolean,
    registrationEnabled: Boolean
) {
    var isRegister by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var infoMsg by remember { mutableStateOf<String?>(null) }

    val scope = rememberCoroutineScope()

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(
                        AGBattleColors.NavyBg,
                        Color(0xFF07122B),
                        AGBattleColors.NavyBg
                    )
                )
            )
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .imePadding()
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Image(
                painter = painterResource(id = R.drawable.ag_logo),
                contentDescription = "AG-BATTLE",
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(88.dp)
                    .clip(RoundedCornerShape(22.dp))
                    .border(2.dp, AGBattleColors.Amber.copy(alpha = 0.75f), RoundedCornerShape(22.dp))
            )

            Spacer(modifier = Modifier.height(14.dp))

            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("AG ", color = Color.White, fontWeight = FontWeight.Black, fontSize = 28.sp)
                Text("BATTLE", color = AGBattleColors.ElectricBlue, fontWeight = FontWeight.Black, fontSize = 28.sp)
            }
            Text(
                text = "INDIA ESPORTS ARENA • NATIVE APP",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.2.sp
            )

            Spacer(modifier = Modifier.height(24.dp))

            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(20.dp),
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.94f),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Column(modifier = Modifier.padding(20.dp)) {
                    Text(
                        text = if (isRegister) "Create Player Account" else "Welcome Back, Champion",
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = if (isRegister) "Join daily Free Fire custom rooms & win real prizes."
                        else "Sign in to access your wallet, matches, and room IDs.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )

                    Spacer(modifier = Modifier.height(18.dp))

                    if (isRegister) {
                        OutlinedTextField(
                            value = name,
                            onValueChange = { name = it },
                            label = { Text("Player Name / IGN") },
                            leadingIcon = { Icon(Icons.Outlined.Person, null) },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp)
                        )
                        Spacer(modifier = Modifier.height(12.dp))
                    }

                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it },
                        label = { Text("Email Address") },
                        leadingIcon = { Icon(Icons.Outlined.Email, null) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp)
                    )
                    Spacer(modifier = Modifier.height(12.dp))

                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = { Text("Password") },
                        leadingIcon = { Icon(Icons.Outlined.Lock, null) },
                        trailingIcon = {
                            IconButton(onClick = { showPassword = !showPassword }) {
                                Icon(
                                    imageVector = if (showPassword) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                                    contentDescription = "Toggle password"
                                )
                            }
                        },
                        singleLine = true,
                        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp)
                    )

                    if (!isRegister) {
                        Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                            TextButton(onClick = {
                                val mail = email.trim()
                                if (mail.isBlank()) {
                                    errorMsg = "Enter your email first to reset password."
                                    return@TextButton
                                }
                                scope.launch {
                                    runCatching {
                                        FirebaseProvider.auth.sendPasswordResetEmail(mail).await()
                                    }.fold(
                                        onSuccess = {
                                            errorMsg = null
                                            infoMsg = "Password reset link sent to $mail."
                                        },
                                        onFailure = { errorMsg = it.message ?: "Reset failed." }
                                    )
                                }
                            }) {
                                Text("Forgot Password?", fontSize = 12.sp)
                            }
                        }
                    } else {
                        Spacer(modifier = Modifier.height(12.dp))
                    }

                    errorMsg?.let {
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(it, color = AGBattleColors.EmberRed, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                    infoMsg?.let {
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(it, color = AGBattleColors.SuccessGreen, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }

                    Spacer(modifier = Modifier.height(12.dp))

                    Button(
                        onClick = {
                            val mail = email.trim()
                            val pass = password
                            if (mail.isBlank() || pass.length < 6) {
                                errorMsg = "Enter a valid email and 6+ character password."
                                return@Button
                            }
                            if (isRegister && !registrationEnabled) {
                                errorMsg = "New player registrations are temporarily paused."
                                return@Button
                            }
                            loading = true
                            errorMsg = null
                            infoMsg = null
                            scope.launch {
                                runCatching {
                                    if (isRegister) {
                                        val res = FirebaseProvider.auth.createUserWithEmailAndPassword(mail, pass).await()
                                        res.user?.let { repository.ensureUserProfile(it, name.trim()) }
                                    } else {
                                        val res = FirebaseProvider.auth.signInWithEmailAndPassword(mail, pass).await()
                                        res.user?.let { repository.ensureUserProfile(it) }
                                    }
                                }.onFailure { err ->
                                    errorMsg = err.message ?: "Authentication failed."
                                }
                                loading = false
                            }
                        },
                        enabled = !loading,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = AGBattleColors.ElectricBlue)
                    ) {
                        if (loading) {
                            CircularProgressIndicator(
                                color = Color.White,
                                modifier = Modifier.size(20.dp),
                                strokeWidth = 2.dp
                            )
                        } else {
                            Text(
                                text = if (isRegister) "CREATE ACCOUNT" else "SIGN IN",
                                fontWeight = FontWeight.Black,
                                color = Color.White
                            )
                        }
                    }

                    val webClientId = BuildConfig.GOOGLE_WEB_CLIENT_ID.trim()
                    val hasValidWebClientId = webClientId.endsWith(".apps.googleusercontent.com")
                    if (googleEnabled && hasValidWebClientId) {
                        Spacer(modifier = Modifier.height(12.dp))
                        OutlinedButton(
                            onClick = {
                                loading = true
                                errorMsg = null
                                scope.launch {
                                    try {
                                        val credentialManager = CredentialManager.create(activity)
                                        val googleOption = GetGoogleIdOption.Builder()
                                            .setFilterByAuthorizedAccounts(false)
                                            .setServerClientId(webClientId)
                                            .build()
                                        val request = GetCredentialRequest.Builder()
                                            .addCredentialOption(googleOption)
                                            .build()
                                        val result = credentialManager.getCredential(activity, request)
                                        val googleIdToken = GoogleIdTokenCredential.createFrom(result.credential.data).idToken
                                        val cred = GoogleAuthProvider.getCredential(googleIdToken, null)
                                        val authRes = FirebaseProvider.auth.signInWithCredential(cred).await()
                                        authRes.user?.let { repository.ensureUserProfile(it) }
                                    } catch (e: androidx.credentials.exceptions.GetCredentialCancellationException) {
                                        errorMsg = "Google Sign-In cancelled."
                                    } catch (e: GetCredentialException) {
                                        errorMsg = e.message ?: "Google Sign-In failed. Check SHA-1 and Web OAuth Client ID."
                                    } catch (e: Exception) {
                                        errorMsg = e.message ?: "Google Sign-In failed."
                                    } finally {
                                        loading = false
                                    }
                                }
                            },
                            enabled = !loading,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp),
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                        ) {
                            Text("Continue with Google", fontWeight = FontWeight.Bold)
                        }
                    }

                    Spacer(modifier = Modifier.height(12.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = if (isRegister) "Already have an account?" else "New to AG-BATTLE?",
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            fontSize = 13.sp
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        TextButton(onClick = {
                            isRegister = !isRegister
                            errorMsg = null
                            infoMsg = null
                        }) {
                            Text(
                                text = if (isRegister) "Sign In" else "Register",
                                color = AGBattleColors.ElectricBlue,
                                fontWeight = FontWeight.ExtraBold
                            )
                        }
                    }
                }
            }
        }
    }
}
