import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ContactRequest } from '../database/entities/contact-request.entity';
import { AdminGuard } from '../tenants/admin.guard';
import {
  AdminContactController,
  ContactController,
} from './contact.controller';
import { ContactService } from './contact.service';

@Module({
  imports: [TypeOrmModule.forFeature([ContactRequest])],
  controllers: [ContactController, AdminContactController],
  providers: [ContactService, AdminGuard],
})
export class ContactModule {}
