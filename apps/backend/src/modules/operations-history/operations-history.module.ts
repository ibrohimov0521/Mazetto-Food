import { Module } from "@nestjs/common";
import { OperationsHistoryController } from "./operations-history.controller";
import { OperationsHistoryService } from "./operations-history.service";

@Module({
  controllers: [OperationsHistoryController],
  providers: [OperationsHistoryService],
})
export class OperationsHistoryModule {}
