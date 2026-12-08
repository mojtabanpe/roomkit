import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:roomkit_app/main.dart';

void main() {
  testWidgets('offline page is RTL Persian and retries', (tester) async {
    var retries = 0;
    await tester.pumpWidget(
      RoomkitApp(
        home: Scaffold(body: OfflinePage(onRetry: () => retries++)),
      ),
    );

    expect(find.text('اتصال برقرار نشد'), findsOneWidget);
    expect(find.text('تلاش مجدد'), findsOneWidget);
    final direction = Directionality.of(tester.element(find.byType(OfflinePage)));
    expect(direction, TextDirection.rtl);

    await tester.tap(find.byKey(const Key('retry')));
    await tester.pump();
    expect(retries, 1);
  });
}
