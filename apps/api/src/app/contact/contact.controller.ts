import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { AdminGuard } from '../tenants/admin.guard';
import { CreateContactRequestDto } from './contact.dto';
import { ContactService, ContactSubmitResult } from './contact.service';

/** nginx sets X-Real-IP from the socket address, so a client cannot spoof it. */
function clientIp(req: Request): string | undefined {
  const real = req.headers['x-real-ip'];
  if (typeof real === 'string' && real) return real;
  return req.ip ?? req.socket?.remoteAddress ?? undefined;
}

@Controller('contact')
export class ContactController {
  constructor(private readonly contact: ContactService) {}

  @Post()
  @HttpCode(201)
  submit(
    @Body() dto: CreateContactRequestDto,
    @Req() req: Request,
  ): Promise<ContactSubmitResult> {
    return this.contact.submit(dto, clientIp(req));
  }
}

/** Read-only inbox for the team, behind the same `ADMIN_TOKEN` as tenants. */
@Controller('admin/contact-requests')
@UseGuards(AdminGuard)
export class AdminContactController {
  constructor(private readonly contact: ContactService) {}

  @Get()
  list(@Query('limit', new DefaultValuePipe(100), ParseIntPipe) limit: number) {
    return this.contact.list(limit);
  }

  @Post(':id/handled')
  @HttpCode(200)
  handled(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.contact.markHandled(id);
  }
}
