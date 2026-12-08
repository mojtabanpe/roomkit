import 'package:flutter_test/flutter_test.dart';
import 'package:roomkit_app/navigation.dart';

void main() {
  group('classifyNavigation', () {
    test('keeps Roomkit pages in the app', () {
      expect(classifyNavigation('https://roomkit.ir/'), LinkAction.inApp);
      expect(classifyNavigation('https://www.roomkit.ir/pricing'), LinkAction.inApp);
      expect(classifyNavigation('https://ROOMKIT.ir/join?code=abc'), LinkAction.inApp);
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
    expect(roomkitHome.toString(), 'https://roomkit.ir/');
  });
}
