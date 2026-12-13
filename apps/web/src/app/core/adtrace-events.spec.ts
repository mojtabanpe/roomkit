import {
  ADTRACE_EVENT_KEYS,
  defaultAdtraceEventTokens,
  resolveAdtraceEventTokens,
} from './adtrace-events';

describe('adtrace-events', () => {
  afterEach(() => {
    document
      .querySelectorAll('meta[name="roomkit-adtrace-events"]')
      .forEach((el) => el.remove());
  });

  it('exposes panel event tokens from file defaults', () => {
    expect(defaultAdtraceEventTokens()).toEqual({
      sign_up: 'cfkk6t',
      tenant_sign_up: 'sm4oh9',
      first_room_created: '65cbzw',
      purchase_started: 'rxueu2',
      purchase: 'd0dv47',
      landing_view: 'o7mb3q',
      cta_create_room: '5he53n',
      cta_guest_join: '9ethpw',
      register_view: 'q7v270',
      register_submit: '8w9ddw',
    });
  });

  it('merges meta overrides for configured keys', () => {
    const meta = document.createElement('meta');
    meta.name = 'roomkit-adtrace-events';
    meta.content = JSON.stringify({
      sign_up: 'abc123',
      bad: 'not valid',
    });
    document.head.appendChild(meta);

    expect(resolveAdtraceEventTokens(document)).toEqual({
      ...defaultAdtraceEventTokens(),
      sign_up: 'abc123',
    });
    expect(ADTRACE_EVENT_KEYS).toContain('sign_up');
  });
});