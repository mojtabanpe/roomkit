import 'package:flutter_test/flutter_test.dart';
import 'package:roomkit_app/navigation.dart';

void main() {
  group('classifyNavigation', () {
    test('keeps the app pages of roomkit.ir in the app', () {
      for (final url in [
        'https://roomkit.ir/join',
        'https://ROOMKIT.ir/join?code=abc',
        'https://www.roomkit.ir/join',
        'https://roomkit.ir/room/standup',
        'https://roomkit.ir/t/acme/standup',
        'https://roomkit.ir/t/acme/standup/call',
        'https://roomkit.ir/login',
        'https://roomkit.ir/register',
        'https://roomkit.ir/profile',
        'https://roomkit.ir/checkout/pro',
        'https://roomkit.ir/agent-rooms',
        'https://roomkit.ir/agent-rooms/channels/7',
        'https://roomkit.ir/agent-rooms/s3cret',
        'https://roomkit.ir/agent-room/panel',
        'https://roomkit.ir/admin',
        'https://roomkit.ir/api/payments/callback?trackId=1',
      ]) {
        expect(classifyNavigation(url), LinkAction.inApp, reason: url);
      }
    });

    test('opens the website pages in the browser', () {
      for (final path in [
        'online-class',
        'online-class-schools',
        'webinar',
        'alternatives',
        'faq',
        'contact',
        'pricing',
        'tenant/register',
      ]) {
        expect(classifyNavigation('https://roomkit.ir/$path'), LinkAction.external, reason: path);
        expect(classifyNavigation('https://www.roomkit.ir/$path'), LinkAction.external, reason: path);
      }
    });

    test('sends the landing page to the app home', () {
      expect(classifyNavigation('https://roomkit.ir'), LinkAction.appHome);
      expect(classifyNavigation('https://roomkit.ir/'), LinkAction.appHome);
      expect(classifyNavigation('https://www.roomkit.ir/?utm_source=x#top'), LinkAction.appHome);
    });

    test('keeps the Roomkit portals in the app', () {
      expect(classifyNavigation('https://tenant.roomkit.ir/'), LinkAction.inApp);
      expect(classifyNavigation('https://dashboard.roomkit.ir/x'), LinkAction.inApp);
    });

    test('keeps the payment round trip in the app', () {
      expect(classifyNavigation('https://gateway.zibal.ir/start/123'), LinkAction.inApp);
      expect(classifyNavigation('https://sep.shaparak.ir/OnlinePG'), LinkAction.inApp);
    });

    test('opens other sites, mail and phone outside the app', () {
      expect(classifyNavigation('https://example.com/'), LinkAction.external);
      expect(classifyNavigation('https://roomkit.ir.evil.com/'), LinkAction.external);
      expect(classifyNavigation('https://notroomkit.ir/'), LinkAction.external);
      expect(classifyNavigation('http://roomkit.ir/'), LinkAction.external);
      expect(classifyNavigation('mailto:info@roomkit.ir'), LinkAction.external);
      expect(classifyNavigation('tel:+982100000000'), LinkAction.external);
    });

    test('loads inline documents in place', () {
      expect(classifyNavigation('about:blank'), LinkAction.inApp);
      expect(classifyNavigation('blob:https://roomkit.ir/1234'), LinkAction.inApp);
    });

    test('blocks unsafe or unknown schemes', () {
      expect(classifyNavigation('file:///sdcard/x'), LinkAction.block);
      expect(classifyNavigation('intent://scan/#Intent;scheme=zxing;end'), LinkAction.block);
      expect(classifyNavigation('javascript:alert(1)'), LinkAction.block);
      expect(classifyNavigation(''), LinkAction.block);
      expect(classifyNavigation('no scheme'), LinkAction.block);
    });
  });

  group('appUserAgent', () {
    const base = 'Mozilla/5.0 (Linux; Android 14; wv) Chrome/131.0 Mobile Safari/537.36';

    test('appends the marker, version and store', () {
      expect(appUserAgent(base, version: '1.0.0', store: 'bazaar'), '$base RoomkitAndroid/1.0.0 (bazaar)');
    });

    test('is idempotent and copes with a missing default', () {
      final once = appUserAgent(base, version: '1.0.0', store: 'direct');
      expect(appUserAgent(once, version: '1.0.0', store: 'direct'), once);
      expect(appUserAgent(null, version: '1.0.0', store: 'myket'), 'RoomkitAndroid/1.0.0 (myket)');
    });
  });

  group('BuildInfo.fromMap', () {
    test('reads the flavor and version', () {
      final info = BuildInfo.fromMap({'store': 'myket', 'version': '1.2.3'});
      expect(info.store, 'myket');
      expect(info.version, '1.2.3');
    });

    test('falls back on missing or odd values', () {
      final info = BuildInfo.fromMap({'store': 'play', 'version': 'x y'});
      expect(info.store, 'direct');
      expect(info.version, '0.0.0');
      expect(BuildInfo.fromMap(null).store, 'direct');
    });
  });

  test('home is https roomkit.ir', () {
    expect(roomkitHome.toString(), 'https://roomkit.ir/join');
    expect(classifyNavigation(roomkitHome.toString()), LinkAction.inApp);
  });

  group('isTrustedMediaOrigin', () {
    test('allows Roomkit pages over https', () {
      expect(isTrustedMediaOrigin('https://roomkit.ir/room/abc'), isTrue);
      expect(isTrustedMediaOrigin('https://www.roomkit.ir/join'), isTrue);
      expect(isTrustedMediaOrigin('https://class.roomkit.ir/'), isTrue);
      expect(isTrustedMediaOrigin('https://roomkit.ir:443/room/x'), isTrue);
    });

    test('refuses other origins, payment pages and odd URLs', () {
      expect(isTrustedMediaOrigin('https://gateway.zibal.ir/start/1'), isFalse);
      expect(isTrustedMediaOrigin('https://sep.shaparak.ir/'), isFalse);
      expect(isTrustedMediaOrigin('https://roomkit.ir.evil.com/'), isFalse);
      expect(isTrustedMediaOrigin('https://evilroomkit.ir/'), isFalse);
      expect(isTrustedMediaOrigin('http://roomkit.ir/'), isFalse);
      expect(isTrustedMediaOrigin('https://roomkit.ir:8443/'), isFalse);
      expect(isTrustedMediaOrigin('about:blank'), isFalse);
      expect(isTrustedMediaOrigin(null), isFalse);
      expect(isTrustedMediaOrigin(''), isFalse);
    });
  });

  group('isMainFrameServerError', () {
    final pages = ['https://roomkit.ir/', 'https://roomkit.ir/pricing'];

    test('shows the retry page for a 5xx on the page itself', () {
      for (final code in [500, 502, 503, 504]) {
        expect(
          isMainFrameServerError(errorUrl: Uri.parse('https://roomkit.ir/pricing'), statusCode: code, pageUrls: pages),
          isTrue,
          reason: 'status $code',
        );
      }
      expect(
        isMainFrameServerError(errorUrl: Uri.parse('https://roomkit.ir'), statusCode: 502, pageUrls: pages),
        isTrue,
      );
      expect(
        isMainFrameServerError(
          errorUrl: Uri.parse('https://roomkit.ir/pricing#plans'),
          statusCode: 500,
          pageUrls: pages,
        ),
        isTrue,
      );
    });

    test('ignores 5xx of images, scripts and API calls', () {
      expect(
        isMainFrameServerError(errorUrl: Uri.parse('https://roomkit.ir/api/me'), statusCode: 503, pageUrls: pages),
        isFalse,
      );
      expect(
        isMainFrameServerError(errorUrl: Uri.parse('https://roomkit.ir/main.js'), statusCode: 500, pageUrls: pages),
        isFalse,
      );
    });

    test('ignores non-5xx codes and missing data', () {
      for (final code in [200, 301, 404, 499, 600]) {
        expect(isMainFrameServerError(errorUrl: Uri.parse(pages.first), statusCode: code, pageUrls: pages), isFalse);
      }
      expect(isMainFrameServerError(errorUrl: null, statusCode: 500, pageUrls: pages), isFalse);
      expect(isMainFrameServerError(errorUrl: Uri.parse(pages.first), statusCode: null, pageUrls: pages), isFalse);
      expect(isMainFrameServerError(errorUrl: Uri.parse(pages.first), statusCode: 500, pageUrls: [null]), isFalse);
    });
  });
}
