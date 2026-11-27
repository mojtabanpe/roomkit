import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  USAGE_MAX_TOPUP_TOMAN,
  USAGE_MIN_TOPUP_TOMAN,
} from '../../billing/billing.constants';

export const PUBLIC_PLAN_CODES = ['free', 'pro', 'usage'] as const;
export type PublicPlanCode = (typeof PUBLIC_PLAN_CODES)[number];

export class CreateTenantWorkspaceDto {
  @IsString()
  @IsNotEmpty({ message: 'نام فروشگاه را وارد کنید.' })
  @MinLength(2, { message: 'نام فروشگاه باید حداقل ۲ نویسه باشد.' })
  @MaxLength(120)
  tenantName!: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @Matches(/^[a-z0-9-]{2,12}$/, {
    message:
      'شناسه فروشگاه فقط حروف کوچک لاتین، رقم و خط تیره (۲ تا ۱۲ نویسه) است.',
  })
  tenantKey!: string;

  @IsIn(PUBLIC_PLAN_CODES, { message: 'پلن انتخاب‌شده معتبر نیست.' })
  plan!: PublicPlanCode;

  /** Initial wallet top-up in Toman when registering on the `usage` plan. */
  @IsOptional()
  @IsInt({ message: 'مبلغ شارژ باید عدد صحیح به تومان باشد.' })
  @Min(USAGE_MIN_TOPUP_TOMAN, {
    message: `حداقل مبلغ شارژ ${USAGE_MIN_TOPUP_TOMAN.toLocaleString('fa-IR')} تومان است.`,
  })
  @Max(USAGE_MAX_TOPUP_TOMAN, {
    message: `حداکثر مبلغ هر بار شارژ ${USAGE_MAX_TOPUP_TOMAN.toLocaleString('fa-IR')} تومان است.`,
  })
  topupAmountToman?: number;
}

export class RegisterTenantDto extends CreateTenantWorkspaceDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'ایمیل معتبر نیست.' })
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(8, { message: 'رمز عبور باید حداقل ۸ نویسه باشد.' })
  @MaxLength(128)
  password!: string;
}
