import { adtracePayloadIncludesToken } from './adtrace-event-delivery';

describe('adtracePayloadIncludesToken', () => {
  it('matches panel tokens in post bodies', () => {
    expect(
      adtracePayloadIncludesToken(
        'https://app.adtrace.io/event',
        'event_token=d0dv47&revenue=70000000',
        'd0dv47',
      ),
    ).toBe(true);
    expect(
      adtracePayloadIncludesToken('https://app.adtrace.io/session', '', 'd0dv47'),
    ).toBe(false);
  });
});