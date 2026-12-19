import { Module } from "@nestjs/common";
import { PrismaModule } from "../../prisma/prisma.module";
import { AdminSearchController } from "./admin-search.controller";
import { AdminSearchService } from "./admin-search.service";

@Module({
  imports: [PrismaModule],
  controllers: [AdminSearchController],
  providers: [AdminSearchService],
})
export class AdminSearchModule {}
