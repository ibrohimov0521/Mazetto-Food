import { forwardRef, Module } from "@nestjs/common";
import { BranchesModule } from "../branches/branches.module";
import { AuthModule } from "../auth/auth.module";
import { CustomerCourierService } from "../customers/customer-courier.service";
import { CustomerOrderEngineService } from "../customers/customer-order-engine.service";
import { KitchenModule } from "../kitchen/kitchen.module";
import { GeocodingModule } from "../geocoding/geocoding.module";
import { OrdersModule } from "../orders/orders.module";
import { PaymentsModule } from "../payments/payments.module";
import { TablesModule } from "../tables/tables.module";
import { CashRegisterModule } from "../cash-register/cash-register.module";
import { PrismaModule } from "../../prisma/prisma.module";
import { TelegramMiniAppController } from "./telegram-mini-app.controller";
import { TelegramInteractiveCheckout } from "./telegram-interactive-checkout.service";
import { TelegramMiniAppService } from "./telegram-mini-app.service";
import { TelegramController } from "./telegram.controller";
import { TelegramCustomerAuthService } from "./telegram-customer-auth.service";
import { TelegramCustomerOrderingService } from "./telegram-customer-ordering.service";
import { TelegramCustomerProductConfiguratorService } from "./telegram-customer-product-configurator.service";
import { TelegramCartService } from "./telegram-cart.service";
import { TelegramCheckoutService } from "./telegram-checkout.service";
import { TelegramCheckoutSessionService } from "./telegram-checkout-session.service";
import { TelegramCustomerScreenService } from "./telegram-customer-screen.service";
import { TelegramOrderNotificationService } from "./telegram-order-notification.service";
import { TelegramCustomerOrderHistoryService } from "./telegram-customer-order-history.service";
import { TelegramStaffService } from "./telegram-staff.service";

import { TelegramCampaignController } from "./telegram-campaign.controller";
import { TelegramCampaignService } from "./telegram-campaign.service";
import { TelegramCampaignWorker } from "./telegram-campaign.worker";
import { TelegramStaffCampaignService } from "./telegram-staff-campaign.service";

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    BranchesModule,
    KitchenModule,
    TablesModule,
    CashRegisterModule,
    forwardRef(() => OrdersModule),
    PaymentsModule,
    GeocodingModule,
  ],
  controllers: [TelegramController, TelegramMiniAppController, TelegramCampaignController],
  providers: [
    CustomerCourierService,
    CustomerOrderEngineService,
    TelegramOrderNotificationService,
    TelegramCustomerAuthService,
    TelegramCustomerScreenService,
    TelegramCheckoutSessionService,
    TelegramCartService,
    TelegramMiniAppService,
    TelegramInteractiveCheckout,
    TelegramCheckoutService,
    TelegramCustomerOrderHistoryService,
    TelegramCustomerOrderingService,
    TelegramCustomerProductConfiguratorService,
    TelegramStaffService,
    TelegramCampaignService,
    TelegramCampaignWorker,
    TelegramStaffCampaignService,
  ],
  exports: [TelegramOrderNotificationService, TelegramCustomerAuthService],
})
export class TelegramModule {}
