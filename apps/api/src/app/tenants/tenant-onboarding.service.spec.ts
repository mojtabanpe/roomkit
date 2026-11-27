import { settingsForPlan } from './tenant-onboarding.service';

describe('TenantOnboardingService', () => {
  it('never grants unlimited before payment and maps signup plans safely', () => {
    expect(settingsForPlan('free')).toMatchObject({
      planMode: 'prepaid',
      maxParticipants: 10,
      includedUnits: 18_000,
    });
    // Pro starts in free/prepaid until Zibal verifies payment
    expect(settingsForPlan('pro')).toMatchObject({
      planMode: 'prepaid',
      maxParticipants: 10,
      includedUnits: 18_000,
    });
    expect(settingsForPlan('usage')).toMatchObject({
      planMode: 'pay_as_you_go',
      maxParticipants: null,
      includedUnits: 0,
    });
  });
});
