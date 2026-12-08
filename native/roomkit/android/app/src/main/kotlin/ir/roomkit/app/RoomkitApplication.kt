package ir.roomkit.app

import android.app.Application
import android.util.Log
import io.adtrace.sdk.AdTrace
import io.adtrace.sdk.AdTraceConfig
import io.adtrace.sdk.LogLevel

/**
 * Starts Adtrace once per process. Session tracking is automatic (the SDK's lifecycle provider), so nothing else
 * calls AdTrace.onResume/onPause. Without a token, or if the SDK rejects the config, the app runs untracked.
 */
class RoomkitApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        startAdtrace()
    }

    private fun startAdtrace() {
        val settings = AdtraceSettings.from(BuildConfig.ADTRACE_APP_TOKEN, BuildConfig.ADTRACE_ENVIRONMENT)
        if (settings == null) {
            Log.i(TAG, "Adtrace disabled: no app token")
            return
        }
        try {
            val environment =
                if (settings.production) AdTraceConfig.ENVIRONMENT_PRODUCTION else AdTraceConfig.ENVIRONMENT_SANDBOX
            // allowSuppressLogLevel = true so SUPRESS is honoured in production builds.
            val config = AdTraceConfig(this, settings.appToken, environment, settings.production)
            config.setLogLevel(if (settings.production) LogLevel.SUPRESS else LogLevel.VERBOSE)
            if (!config.isValid) {
                Log.w(TAG, "Adtrace disabled: invalid config")
                return
            }
            AdTrace.onCreate(config)
        } catch (error: Throwable) {
            // Attribution must never take the app down.
            Log.w(TAG, "Adtrace failed to start", error)
        }
    }

    private companion object {
        const val TAG = "Roomkit"
    }
}

/** Pure parsing of the build-time Adtrace settings, kept apart so it is unit-testable. */
data class AdtraceSettings(val appToken: String, val production: Boolean) {
    companion object {
        fun from(token: String, environment: String): AdtraceSettings? {
            val trimmed = token.trim()
            if (trimmed.isEmpty()) return null
            return AdtraceSettings(trimmed, environment.trim().equals("production", ignoreCase = true))
        }
    }
}
