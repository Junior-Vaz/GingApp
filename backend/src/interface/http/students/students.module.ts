import { Module } from '@nestjs/common';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { PeopleCoreModule } from '../people/people-core.module';
import { StudentAccessController } from './student-access.controller';
import { StudentAccessService } from './student-access.service';
import { StudentGuardiansService } from './student-guardians.service';
import { StudentRosterController } from './student-roster.controller';
import { StudentRosterService } from './student-roster.service';
import { StudentTransferController } from './student-transfer.controller';
import { StudentTransferService } from './student-transfer.service';
import { StudentsController } from './students.controller';
import { StudentsService } from './students.service';

@Module({
  imports: [SubscriptionsModule, PeopleCoreModule],
  // StudentTransferController e StudentRosterController ANTES do StudentsController: `GET /students/export.csv` e `/students/roster.pdf`
  // não podem cair em `GET /students/:id`.
  controllers: [StudentTransferController, StudentRosterController, StudentsController, StudentAccessController],
  providers: [StudentsService, StudentAccessService, StudentGuardiansService, StudentTransferService, StudentRosterService],
  exports: [StudentsService, StudentAccessService],
})
export class StudentsModule {}
