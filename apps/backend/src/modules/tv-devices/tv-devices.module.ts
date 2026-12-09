import { Module } from "@nestjs/common";
import { PrismaModule } from "../../prisma/prisma.module";
import { TvDevicesController } from "./tv-devices.controller";
import { TvDevicesService } from "./tv-devices.service";

@Module({
  imports: [PrismaModule],
  controllers: [TvDevicesController],
  providers: [TvDevicesService],
})
export class TvDevicesModule {}
