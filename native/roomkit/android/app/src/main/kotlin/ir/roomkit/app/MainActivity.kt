package ir.roomkit.app

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * Hosts the Flutter WebView shell (lib/main.dart). Adtrace starts in [RoomkitApplication]; this activity only
 * tells Dart which store flavor and version it is, for the WebView user agent.
 */
class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "buildInfo" -> result.success(mapOf("store" to BuildConfig.STORE, "version" to BuildConfig.VERSION_NAME))
                else -> result.notImplemented()
            }
        }
    }

    private companion object {
        const val CHANNEL = "ir.roomkit.app/build"
    }
}
