import { Module } from '@nestjs/common';
import { PasscodeGuardService } from './passcode-guard.service';

@Module({
  providers: [PasscodeGuardService],
  exports: [PasscodeGuardService],
})
export class PasscodeModule {}