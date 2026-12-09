import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

import 'navigation.dart';

const Color brandBackground = Color(0xFFFAF8FF);
const Color brandPrimary = Color(0xFF1D4ED8);

const MethodChannel _buildChannel = MethodChannel('ir.roomkit.app/build');

Future<BuildInfo> loadBuildInfo() async {
  try {
    final map = await _buildChannel.invokeMapMethod<Object?, Object?>('buildInfo');
    return BuildInfo.fromMap(map);
  } on Object {
    return BuildInfo.fallback;
  }
}

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const RoomkitApp());
}

class RoomkitApp extends StatelessWidget {
  const RoomkitApp({super.key, this.home});

  /// Replaced in widget tests, where no platform WebView exists.
  final Widget? home;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'روم‌کیت',
      debugShowCheckedModeBanner: false,
      locale: const Locale('fa'),
      supportedLocales: const [Locale('fa')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: brandPrimary, primary: brandPrimary, surface: brandBackground),
        scaffoldBackgroundColor: brandBackground,
      ),
      builder: (context, child) => Directionality(textDirection: TextDirection.rtl, child: child!),
      home: home ?? const RoomkitShell(),
    );
  }
}

/// The WebView around roomkit.ir, with back handling, external links,
/// camera/microphone grants for classes and an offline page.
class RoomkitShell extends StatefulWidget {
  const RoomkitShell({super.key});

  @override
  State<RoomkitShell> createState() => _RoomkitShellState();
}

class _RoomkitShellState extends State<RoomkitShell> {
  late final WebViewController _controller;
  bool _failed = false;
  int _progress = 0;

  /// Main-frame URLs of the current load: the requested one and the started one
  /// (they differ after a redirect). Used to tell a page 5xx from a resource 5xx.
  String? _requestedUrl;
  String? _startedUrl;

  @override
  void initState() {
    super.initState();
    _controller = WebViewController(onPermissionRequest: _onPermissionRequest)
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(brandBackground)
      ..setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: _onNavigationRequest,
          onProgress: (value) => setState(() => _progress = value),
          onPageStarted: (url) => _startedUrl = url,
          onUrlChange: (change) => _startedUrl = change.url ?? _startedUrl,
          onWebResourceError: (error) {
            if (error.isForMainFrame ?? true) setState(() => _failed = true);
          },
          onHttpError: (error) {
            final isPageError = isMainFrameServerError(
              errorUrl: error.request?.uri,
              statusCode: error.response?.statusCode,
              pageUrls: [_requestedUrl, _startedUrl],
            );
            if (isPageError) setState(() => _failed = true);
          },
        ),
      );
    final platform = _controller.platform;
    if (platform is AndroidWebViewController) {
      // Meetings start audio/video from page scripts, not only from taps.
      platform.setMediaPlaybackRequiresUserGesture(false);
    }
    _start();
  }

  Future<void> _start() async {
    final info = await loadBuildInfo();
    try {
      final base = await _controller.getUserAgent();
      await _controller.setUserAgent(appUserAgent(base, version: info.version, store: info.store));
    } on Object catch (error) {
      debugPrint('Roomkit: user agent not set: $error');
    }
    await _load(roomkitHome);
  }

  Future<void> _load(Uri url) {
    _requestedUrl = url.toString();
    return _controller.loadRequest(url);
  }

  Future<NavigationDecision> _onNavigationRequest(NavigationRequest request) async {
    if (!request.isMainFrame) return NavigationDecision.navigate;
    switch (classifyNavigation(request.url)) {
      case LinkAction.inApp:
        _requestedUrl = request.url;
        if (_failed) setState(() => _failed = false);
        return NavigationDecision.navigate;
      case LinkAction.external:
        final uri = Uri.parse(request.url);
        try {
          await launchUrl(uri, mode: LaunchMode.externalApplication);
        } on Object catch (error) {
          debugPrint('Roomkit: cannot open ${uri.scheme} link: $error');
        }
        return NavigationDecision.prevent;
      case LinkAction.block:
        return NavigationDecision.prevent;
      case LinkAction.appHome:
        if (_failed) setState(() => _failed = false);
        unawaited(_load(roomkitHome));
        return NavigationDecision.prevent;
    }
  }

  /// WebRTC asks for the camera or microphone: only a Roomkit page may, and
  /// Android asks the user first; then the page gets the answer.
  Future<void> _onPermissionRequest(WebViewPermissionRequest request) async {
    if (!isTrustedMediaOrigin(await _controller.currentUrl())) {
      await request.deny();
      return;
    }
    final wanted = <Permission>[
      if (request.types.contains(WebViewPermissionResourceType.camera)) Permission.camera,
      if (request.types.contains(WebViewPermissionResourceType.microphone)) Permission.microphone,
    ];
    if (wanted.isEmpty) {
      await request.deny();
      return;
    }
    final statuses = await wanted.request();
    final granted = statuses.values.every((status) => status.isGranted || status.isLimited);
    if (granted) {
      await request.grant();
    } else {
      await request.deny();
    }
  }

  Future<void> _retry() async {
    setState(() => _failed = false);
    final current = await _controller.currentUrl();
    if (current == null || current.isEmpty || current == 'about:blank') {
      await _load(roomkitHome);
    } else {
      _requestedUrl = current;
      await _controller.reload();
    }
  }

  Future<void> _onBack() async {
    if (await _controller.canGoBack()) {
      if (_failed) setState(() => _failed = false);
      await _controller.goBack();
    } else {
      await SystemNavigator.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _onBack();
      },
      child: Scaffold(
        body: SafeArea(
          child: Stack(
            children: [
              WebViewWidget(controller: _controller),
              if (_progress < 100 && !_failed)
                const Align(alignment: Alignment.topCenter, child: LinearProgressIndicator(minHeight: 2)),
              if (_failed) Positioned.fill(child: OfflinePage(onRetry: _retry)),
            ],
          ),
        ),
      ),
    );
  }
}

/// Shown when roomkit.ir cannot be reached: no internet, DNS, or an HTTP 5xx page.
class OfflinePage extends StatelessWidget {
  const OfflinePage({super.key, required this.onRetry});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ColoredBox(
      color: brandBackground,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.wifi_off_rounded, size: 64, color: theme.colorScheme.primary),
              const SizedBox(height: 16),
              Text('اتصال برقرار نشد', style: theme.textTheme.titleLarge, textAlign: TextAlign.center),
              const SizedBox(height: 8),
              Text(
                'اینترنت خود را بررسی کنید و دوباره تلاش کنید.',
                style: theme.textTheme.bodyMedium,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 24),
              FilledButton.icon(
                key: const Key('retry'),
                onPressed: onRetry,
                icon: const Icon(Icons.refresh_rounded),
                label: const Text('تلاش مجدد'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
