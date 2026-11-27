import { IsInt, Max, Min } from 'class-validator';
import {
  USAGE_MAX_TOPUP_TOMAN,
  USAGE_MIN_TOPUP_TOMAN,
} from '../billing.constants';

export class UsageTopupDto {
  @IsInt({ message: 'مبلغ شارژ باید عدد صحیح به تومان باشد.' })
  @Min(USAGE_MIN_TOPUP_TOMAN, {
    message: `حداقل مبلغ شارژ ${USAGE_MIN_TOPUP_TOMAN.toLocaleString('fa-IR')} تومان است.`,
  })
  @Max(USAGE_MAX_TOPUP_TOMAN, {
    message: `حداکثر مبلغ هر بار شارژ ${USAGE_MAX_TOPUP_TOMAN.toLocaleString('fa-IR')} تومان است.`,
  })
  amountToman!: number;
}
