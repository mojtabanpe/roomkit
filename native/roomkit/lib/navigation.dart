/// Pure navigation and build-info helpers of the WebView shell, kept free of
/// Flutter plugins so they are unit-testable.
library;

/// Where the app starts: the join page, not the website's landing page.
final Uri roomkitHome = Uri.parse('https://roomkit.ir/join');

/// Marker the web app looks for in the user agent (it then skips its own web
/// Adtrace SDK, because the native SDK already attributes this install).
const String appUserAgentMarker = 'RoomkitAndroid';

/// What the shell does with a main-frame navigation.
enum LinkAction {
  /// Load it inside the WebView.
  inApp,

  /// Hand it to another app (browser, mail, dialer) and stay on the page.
  external,

  /// Ignore it (unsupported or unsafe schemes such as `file:` or `intent:`).
  block,

  /// The website's landing page: load the app home ([roomkitHome]) instead.
  appHome,
}

/// The website itself (landing and marketing pages live here).
const Set<String> _siteHosts = {'roomkit.ir', 'www.roomkit.ir'};

/// First path segments of the app's own pages on the website host: join, calls,
/// tenant rooms, account, checkout, agent rooms, admin, and the API (payment
/// callback). Everything else there is the website and opens in the browser.
const Set<String> appPathSegments = {
  'join',
  'room',
  't',
  'login',
  'register',
  'profile',
  'checkout',
  'agent-rooms',
  'agent-room',
  'admin',
  'api',
};

/// How a page on roomkit.ir / www.roomkit.ir opens in the app.
LinkAction classifySitePath(String path) {
  final segments = path.split('/').where((s) => s.isNotEmpty).toList();
  if (segments.isEmpty) return LinkAction.appHome;
  return appPathSegments.contains(segments.first) ? LinkAction.inApp : LinkAction.external;
}

/// Hosts that stay inside the WebView: Roomkit itself, plus the Zibal payment
/// gateway and Shaparak bank pages, so a payment returns to the app session.
bool isInAppHost(String host) {
  final h = host.toLowerCase();
  return h == 'roomkit.ir' ||
      h.endsWith('.roomkit.ir') ||
      h == 'gateway.zibal.ir' ||
      h == 'shaparak.ir' ||
      h.endsWith('.shaparak.ir');
}

/// Pages that may use the camera and microphone: Roomkit only, over https.
/// The payment hosts that stay in the app never get media access.
///
/// webview_flutter does not expose the requesting frame's origin
/// (Android's PermissionRequest.getOrigin), so the shell checks the top-level
/// page. A cross-origin iframe on a Roomkit page can only ask at all when the
/// Roomkit page grants it through the iframe's `allow` attribute.
bool isTrustedMediaOrigin(String? pageUrl) {
  final uri = Uri.tryParse((pageUrl ?? '').trim());
  if (uri == null || uri.scheme.toLowerCase() != 'https' || uri.hasPort && uri.port != 443) return false;
  final host = uri.host.toLowerCase();
  return host == 'roomkit.ir' || host.endsWith('.roomkit.ir');
}

String _pageKey(Uri uri) {
  final clean = uri.removeFragment();
  return (clean.path.isEmpty ? clean.replace(path: '/') : clean).toString();
}

/// Whether an HTTP error report is a 5xx for the page itself (not an image,
/// script or API call on it). Android reports HTTP errors for every resource,
/// so the error URL is matched against the page URLs the shell has seen.
bool isMainFrameServerError({required Uri? errorUrl, required int? statusCode, required Iterable<String?> pageUrls}) {
  if (errorUrl == null || statusCode == null || statusCode < 500 || statusCode > 599) return false;
  final key = _pageKey(errorUrl);
  for (final page in pageUrls) {
    final uri = page == null ? null : Uri.tryParse(page);
    if (uri != null && _pageKey(uri) == key) return true;
  }
  return false;
}

const Set<String> _externalSchemes = {'mailto', 'tel', 'sms', 'market', 'bazaar', 'myket', 'tg', 'whatsapp'};

/// Decides how to open [url]. Only main-frame navigations should be routed
/// here; sub-frames (embeds) always load in place.
LinkAction classifyNavigation(String url) {
  final uri = Uri.tryParse(url.trim());
  if (uri == null || uri.scheme.isEmpty) return LinkAction.block;
  final scheme = uri.scheme.toLowerCase();
  switch (scheme) {
    case 'about':
    case 'data':
    case 'blob':
      return LinkAction.inApp;
    case 'https':
      if (_siteHosts.contains(uri.host.toLowerCase()) && (!uri.hasPort || uri.port == 443)) {
        return classifySitePath(uri.path);
      }
      return isInAppHost(uri.host) ? LinkAction.inApp : LinkAction.external;
    case 'http':
      // Cleartext is disabled in the app; let the browser deal with it.
      return LinkAction.external;
    default:
      return _externalSchemes.contains(scheme) ? LinkAction.external : LinkAction.block;
  }
}

/// Appends the app marker to the WebView's default user agent, keeping the
/// Chrome token so the site sees a normal mobile browser.
String appUserAgent(String? baseUserAgent, {required String version, required String store}) {
  final base = (baseUserAgent ?? '').trim();
  final suffix = '$appUserAgentMarker/$version ($store)';
  if (base.contains(appUserAgentMarker)) return base;
  return base.isEmpty ? suffix : '$base $suffix';
}

/// Build facts reported by the Android side (flavor and versionName).
class BuildInfo {
  const BuildInfo({required this.store, required this.version});

  /// Used when the platform channel is missing (tests, or an unexpected build).
  static const BuildInfo fallback = BuildInfo(store: 'direct', version: '0.0.0');

  static const Set<String> stores = {'direct', 'bazaar', 'myket'};

  final String store;
  final String version;

  factory BuildInfo.fromMap(Map<Object?, Object?>? map) {
    final store = map?['store'];
    final version = map?['version'];
    return BuildInfo(
      store: store is String && stores.contains(store) ? store : fallback.store,
      version: version is String && RegExp(r'^[0-9A-Za-z.+-]{1,32}$').hasMatch(version) ? version : fallback.version,
    );
  }
}
