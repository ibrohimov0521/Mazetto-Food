import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { PrismaModule } from "../../prisma/prisma.module";
import { CustomerAuthGuard } from "../../common/guards/customer-auth.guard";
import { BranchesModule } from "../branches/branches.module";
import { KitchenModule } from "../kitchen/kitchen.module";
import { OrdersModule } from "../orders/orders.module";
import { PaymentsModule } from "../payments/payments.module";
import { TelegramModule } from "../telegram/telegram.module";
import { CustomerOrderEngineService } from "./customer-order-engine.service";
import {
  CustomerPublicController,
  CustomersAdminController,
} from "./customers.controller";
import { CustomerAuthService } from "./customer-auth.service";
import { CourierTrackingService } from "./courier-tracking.service";
import { CustomerCourierService } from "./customer-courier.service";
import { CustomersService } from "./customers.service";
import { CustomerAddressesService } from "./customer-addresses.service";

@Module({
  imports: [
    JwtModule.register({}),
    PrismaModule,
    BranchesModule,
    KitchenModule,
    OrdersModule,
    PaymentsModule,
    TelegramModule,
  ],
  controllers: [CustomerPublicController, CustomersAdminController],
  providers: [
    CustomerAuthGuard,
    CustomersService,
    CustomerAuthService,
    CustomerCourierService,
    CourierTrackingService,
    CustomerOrderEngineService,
    CustomerAddressesService,
  ],
  exports: [CustomerOrderEngineService],
})
export class CustomersModule {}
