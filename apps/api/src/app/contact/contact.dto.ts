import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ContactTopic } from '../database/entities/contact-request.entity';

export const CONTACT_TOPICS: ContactTopic[] = ['demo', 'sales', 'support'];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateContactRequestDto {
  @IsOptional()
  @IsIn(CONTACT_TOPICS)
  topic?: ContactTopic;

  @Transform(trim)
  @IsString()
  @MinLength(2, { message: 'نام را کامل بنویسید.' })
  @MaxLength(80)
  name!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2, { message: 'نام مدرسه یا سازمان را بنویسید.' })
  @MaxLength(120)
  organization!: string;

  /** Email or phone number; validated and normalised by the service. */
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'ایمیل یا شمارهٔ تماس را بنویسید.' })
  @MaxLength(160)
  contact!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000, { message: 'توضیح حداکثر ۱۰۰۰ نویسه باشد.' })
  message?: string;

  /** Honeypot: hidden from people, filled in by naive bots. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}
