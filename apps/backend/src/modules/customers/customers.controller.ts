import {
  Body,
  Controller,
  Delete,
  Put,
  Get,
  Header,
  HttpCode,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import type { Response } from "express";
import { PERMISSIONS } from "../../common/auth/permissions";
import {
  ListCustomerOrdersDto,
  ListCustomersDto,
  ListCustomerDirectoryDto,
  ListCourierOrdersDto,
  ListOnlineOrdersDto,
  AssignCourierDto,
  UpdateCourierOrderStatusDto,
} from "./dto/list-customers.dto";
import { CancelCustomerOrderDto } from "./dto/cancel-customer-order.dto";
import { CurrentCustomer } from "../../common/decorators/current-customer.decorator";
import { CustomerAuth } from "../../common/decorators/customer-auth.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CorrelationId } from "../../common/decorators/correlation-id.decorator";
import { Permissions } from "../../common/decorators/permissions.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { RequiresTenantFeature } from "../../common/decorators/tenant-feature.decorator";
import type { AuthenticatedCustomer, CustomerAuthenticatedRequest } from "../../common/types/authenticated-customer";
import { requireTrustedTenantId } from "../../common/tenant/require-trusted-tenant";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import {
  CustomerCheckoutQuoteDto,
  CreateOnlineOrderDto,
  CustomerLogoutDto,
  CustomerRefreshDto,
  CustomerRequestCodeDto,
  CustomerVerifyCodeDto,
} from "./dto/customer.dto";
import { CustomerAuthService } from "./customer-auth.service";
import { CustomerCourierService } from "./customer-courier.service";
import { CourierTrackingService } from "./courier-tracking.service";
import { UpdateCourierLocationDto } from "./dto/courier-tracking.dto";
import { CustomersService } from "./customers.service";
import { CustomerAddressesService } from "./customer-addresses.service";
import { DeliveryLocationDto, SaveCustomerAddressDto } from "./dto/delivery-location.dto";
import { clearRefreshCookie, CUSTOMER_REFRESH_COOKIE, readRefreshToken, setRefreshCookie } from "../../common/auth/refresh-cookie";

const CUSTOMER_COOKIE_PATH = "/api/v1/customer/auth";

@Controller("customer")
@RequiresTenantFeature("CUSTOMER_WEB")
export class CustomerPublicController {
  constructor(
    private readonly customersService: CustomersService,
    private readonly customerAuth: CustomerAuthService,
    private readonly addressesService: CustomerAddressesService,
    private readonly tracking: CourierTrackingService,
  ) {}

  @CustomerAuth()
  @Get("me/addresses")
  listAddresses(@CurrentCustomer() customer: AuthenticatedCustomer) {
    return this.addressesService.list(customer.id);
  }

  @CustomerAuth()
  @Put("me/addresses/:id")
  saveAddress(
    @CurrentCustomer() customer: AuthenticatedCustomer,
    @Param("id") id: string,
    @Body() dto: SaveCustomerAddressDto,
  ) {
    return this.addressesService.save(customer.id, id, dto);
  }

  @CustomerAuth()
  @Delete("me/addresses/:id")
  deleteAddress(
    @CurrentCustomer() customer: AuthenticatedCustomer,
    @Param("id") id: string,
  ) {
    return this.addressesService.remove(customer.id, id);
  }

  @Public()
  @Post("auth/request-code")
  requestCode(
    @Body() dto: CustomerRequestCodeDto,
    @Req() request: CustomerAuthenticatedRequest,
  ) {
    return this.customerAuth.requestCode(
      dto,
      requireTrustedTenantId(request.tenantContext),
    );
  }

  @Public()
  @Post("auth/verify-code")
  async verifyCode(
    @Body() dto: CustomerVerifyCodeDto,
    @Req() request: CustomerAuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.customerAuth.verifyCode(
      dto,
      requireTrustedTenantId(request.tenantContext),
    );
    setRefreshCookie(response, CUSTOMER_REFRESH_COOKIE, result.tokens.refreshToken, CUSTOMER_COOKIE_PATH, Number(process.env.CUSTOMER_JWT_REFRESH_EXPIRES_IN_SECONDS ?? 604800));
    return result;
  }

  @Public()
  @Post("auth/refresh")
  async refresh(
    @Body() dto: CustomerRefreshDto,
    @Req() request: CustomerAuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = readRefreshToken(request, dto.refreshToken, CUSTOMER_REFRESH_COOKIE);
    if (!refreshToken) throw new UnauthorizedException("Refresh token is required");
    const result = await this.customerAuth.refresh(
      { refreshToken },
      requireTrustedTenantId(request.tenantContext),
    );
    setRefreshCookie(response, CUSTOMER_REFRESH_COOKIE, result.tokens.refreshToken, CUSTOMER_COOKIE_PATH, Number(process.env.CUSTOMER_JWT_REFRESH_EXPIRES_IN_SECONDS ?? 604800));
    return result;
  }

  @Public()
  @Post("auth/logout")
  logout(
    @Body() dto: CustomerLogoutDto,
    @Req() request: CustomerAuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = readRefreshToken(request, dto.refreshToken, CUSTOMER_REFRESH_COOKIE);
    clearRefreshCookie(response, CUSTOMER_REFRESH_COOKIE, CUSTOMER_COOKIE_PATH);
    return refreshToken
      ? this.customerAuth.logout(
          { refreshToken },
          requireTrustedTenantId(request.tenantContext),
        )
      : { revoked: false };
  }

  @CustomerAuth()
  @Get("auth/me")
  getMe(@CurrentCustomer() customer: AuthenticatedCustomer) {
    return this.customersService.getMe(customer.id);
  }

  @Public()
  @Get("menu/categories")
  listCategories(
    @Query("branchId") branchId: string | undefined,
    @Req() request: CustomerAuthenticatedRequest,
  ) {
    return this.customersService.listCategories(
      branchId,
      requireTrustedTenantId(request.tenantContext),
    );
  }

  @Public()
  @Get("branches")
  listBranches(@Req() request: CustomerAuthenticatedRequest) {
    return this.customersService.listBranches(
      requireTrustedTenantId(request.tenantContext),
    );
  }

  @Public()
  @Get("menu/products")
  listProducts(
    @Query("branchId") branchId: string | undefined,
    @Query("categoryId") categoryId: string | undefined,
    @Req() request: CustomerAuthenticatedRequest,
  ) {
    return this.customersService.listProducts(
      branchId,
      categoryId,
      requireTrustedTenantId(request.tenantContext),
    );
  }

  @Public()
  @Get("menu/products/:id")
  getProduct(
    @Param("id") id: string,
    @Query("branchId") branchId: string | undefined,
    @Req() request: CustomerAuthenticatedRequest,
  ) {
    return this.customersService.getProduct(
      id,
      branchId,
      requireTrustedTenantId(request.tenantContext),
    );
  }

  @CustomerAuth()
  @RequiresTenantFeature("WEB_ORDERS")
  @Post("checkout/quote")
  quoteCheckout(
    @CurrentCustomer() customer: AuthenticatedCustomer,
    @Body() dto: CustomerCheckoutQuoteDto,
  ) {
    return this.customersService.quoteCheckout(customer.id, dto);
  }

  @CustomerAuth()
  @RequiresTenantFeature("WEB_ORDERS")
  @Post("orders")
  createOnlineOrder(
    @CurrentCustomer() customer: AuthenticatedCustomer,
    @Body() dto: CreateOnlineOrderDto,
  ) {
    return this.customersService.createOnlineOrder(customer.id, dto);
  }

  @CustomerAuth()
  @Header("Cache-Control", "private, no-store")
  @Get("me/favorites")
  listFavorites(@CurrentCustomer() customer: AuthenticatedCustomer) {
    return this.customersService.listFavorites(customer.id, customer.tenantId);
  }

  @CustomerAuth()
  @Header("Cache-Control", "private, no-store")
  @Put("me/favorites/:productId")
  saveFavorite(@CurrentCustomer() customer: AuthenticatedCustomer, @Param("productId") productId: string) {
    return this.customersService.setFavorite(customer.id, customer.tenantId, productId, true);
  }

  @CustomerAuth()
  @Header("Cache-Control", "private, no-store")
  @Delete("me/favorites/:productId")
  removeFavorite(@CurrentCustomer() customer: AuthenticatedCustomer, @Param("productId") productId: string) {
    return this.customersService.setFavorite(customer.id, customer.tenantId, productId, false);
  }

  @CustomerAuth()
  @Get("me/dashboard")
  getDashboard(@CurrentCustomer() customer: AuthenticatedCustomer) {
    return this.customersService.getCustomerDashboard(customer.id);
  }

  @CustomerAuth()
  @Header("Cache-Control", "private, no-store")
  @Get("me/repeat-picks")
  getRepeatPicks(@CurrentCustomer() customer: AuthenticatedCustomer) {
    return this.customersService.getRepeatProductIds(customer.id, customer.tenantId);
  }

  @CustomerAuth()
  @Get("me/orders")
  listOrders(
    @CurrentCustomer() customer: AuthenticatedCustomer,
    @Query() query: ListCustomerOrdersDto,
  ) {
    return this.customersService.listCustomerOrders(customer.id, query);
  }

  @CustomerAuth()
  @Header("Cache-Control", "private, no-store")
  @Get("me/orders/active")
  getActiveOrders(@CurrentCustomer() customer: AuthenticatedCustomer) {
    return this.customersService.listActiveCustomerOrders(customer.id, customer.tenantId);
  }

  @CustomerAuth()
  @Get("me/orders/:id")
  getOrder(
    @CurrentCustomer() customer: AuthenticatedCustomer,
    @Param("id") id: string,
  ) {
    return this.customersService.getCustomerOrder(customer.id, id);
  }

  @CustomerAuth()
  @Header("Cache-Control", "private, no-store")
  @Get("me/orders/:id/tracking")
  getTracking(
    @CurrentCustomer() customer: AuthenticatedCustomer,
    @Param("id") id: string,
  ) {
    return this.tracking.read(id, customer.id, customer.tenantId);
  }

  /*
   * Mijoz buyurtmani O'ZI bekor qiladi — faqat oshxona tayyorlashni
   * boshlamagan bo'lsa. Qoidalar va rad etish xabarlari
   * `customerCancelRejection` da.
   */
  @CustomerAuth()
  @Patch("me/orders/:id/address")
  updateOrderAddress(@CurrentCustomer() customer: AuthenticatedCustomer, @Param("id") id: string, @Body() dto: DeliveryLocationDto) {
    return this.customersService.updateOrderAddress(customer.id, customer.tenantId, id, dto);
  }

  @CustomerAuth()
  @Patch("me/orders/:id/cancel")
  cancelOrder(
    @CurrentCustomer() customer: AuthenticatedCustomer,
    @Param("id") id: string,
    @Body() dto: CancelCustomerOrderDto,
  ) {
    return this.customersService.cancelCustomerOrder(customer.id, id, dto);
  }
}

@Controller()
export class CustomersAdminController {
  constructor(
    private readonly customersService: CustomersService,
    private readonly courierService: CustomerCourierService,
    private readonly tracking: CourierTrackingService,
  ) {}

  @Get("customers")
  @Permissions(PERMISSIONS.CUSTOMER_VIEW)
  listCustomers(
    @Query() query: ListCustomersDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.customersService.listCustomers(query, user);
  }

  @Get("customers/directory")
  @Permissions(PERMISSIONS.CUSTOMER_VIEW)
  getCustomerDirectory(@Query() query: ListCustomerDirectoryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.customersService.getCustomerDirectory(query, user);
  }

  @Get("customers/statistics")
  @Permissions(PERMISSIONS.CUSTOMER_VIEW)
  getCustomerStats(@CurrentUser() user: AuthenticatedUser) {
    return this.customersService.getCustomerStats(user);
  }

  @Get("customers/telegram-statistics")
  @RequiresTenantFeature("TELEGRAM_ORDERS")
  @Permissions(PERMISSIONS.CUSTOMER_VIEW)
  getTelegramStats(@CurrentUser() user: AuthenticatedUser) {
    return this.customersService.getTelegramStats(user);
  }

  @Delete("customers/bulk")
  @Permissions(PERMISSIONS.CUSTOMER_DELETE)
  deleteCustomersBulk(
    @Body() dto: { ids: string[] },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.customersService.deleteCustomersBulk(dto.ids, user);
  }

  @Get("online-orders")
  @RequiresTenantFeature("WEB_ORDERS")
  @Permissions(PERMISSIONS.ONLINE_ORDER_VIEW)
  listOnlineOrders(
    @Query() query: ListOnlineOrdersDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.customersService.listOnlineOrders(query, user);
  }

  @Get("courier/payment-methods")
  @Header("Cache-Control", "private, no-store")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  listCourierPaymentMethods(@CurrentUser() user: AuthenticatedUser) {
    return this.courierService.listCollectionMethods(user);
  }

  @Get("courier/orders")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_VIEW)
  listCourierOrders(
    @Query() query: ListCourierOrdersDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.courierService.listCourierDeliveryOrders(query, user);
  }

  @Get("courier/orders/history")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_VIEW)
  listCourierOrderHistory(
    @Query() query: ListOnlineOrdersDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.courierService.listCourierDeliveryOrderHistory(query, user);
  }

  /*
   * Kuryerlar nazorati (5.5). `COURIER_MANAGE` — KURYERGA BERILMAGAN:
   * kuryer o'z buyurtmasini oladi, lekin boshqasinikini tortib ololmaydi.
   */
  @Get("couriers")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_MANAGE)
  listCouriers(@CurrentUser() user: AuthenticatedUser) {
    return this.courierService.listCouriers(user);
  }

  @Get("couriers/deliveries")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_MANAGE)
  listActiveDeliveries(@CurrentUser() user: AuthenticatedUser) {
    return this.courierService.listActiveDeliveries(user);
  }

  @Patch("courier/orders/:id/assign")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_MANAGE)
  assignCourier(
    @Param("id") id: string,
    @Body() dto: AssignCourierDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.courierService.assignCourier(id, dto.employeeId, user);
  }

  @Get("courier/tracking/eligible")
  @Header("Cache-Control", "private, no-store")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  eligibleTrackingOrders(@CurrentUser() user: AuthenticatedUser) {
    return this.tracking.eligibleOrders(user);
  }

  @Get("courier/navigation/access")
  @Header("Cache-Control", "private, no-store")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  courierNavigationAccess(@CurrentUser() user: AuthenticatedUser) {
    this.tracking.assertNativeNavigationPilot(user);
    return { enabled: true };
  }

  @Get("courier/navigation/plan")
  @Header("Cache-Control", "private, no-store")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  courierNavigationPlan(@CurrentUser() user: AuthenticatedUser) {
    return this.tracking.readCourierPlan(user);
  }

  @Get("courier/orders/:id/location")
  @Header("Cache-Control", "private, no-store")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  readCourierTracking(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.tracking.readForCourier(id, user);
  }

  @Get("courier/orders/:id/navigation")
  @Header("Cache-Control", "private, no-store")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  readCourierNavigation(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.tracking.readForCourier(id, user, true);
  }

  @Post("courier/orders/:id/location")
  @HttpCode(200)
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  startTracking(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.tracking.start(id, user);
  }

  @Post("courier/orders/:id/native-location/session")
  @HttpCode(200)
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  startNativeTracking(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    this.tracking.assertNativeNavigationPilot(user);
    return this.tracking.start(id, user, true);
  }

  @Post("courier/orders/:id/native-location/fix")
  @HttpCode(200)
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  updateNativeTracking(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateCourierLocationDto,
  ) {
    this.tracking.assertNativeNavigationPilot(user);
    return this.tracking.update(id, user, dto, true);
  }

  @Patch("courier/orders/:id/location")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  updateTracking(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateCourierLocationDto,
  ) {
    return this.tracking.update(id, user, dto);
  }

  @Delete("courier/orders/:id/location")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  stopTracking(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("x-tracking-session") sessionId?: string,
  ) {
    return this.tracking.stop(id, user, sessionId);
  }

  @Patch("courier/orders/:id/status")
  @RequiresTenantFeature("DELIVERY")
  @Permissions(PERMISSIONS.COURIER_DELIVERY_UPDATE)
  updateCourierOrderStatus(
    @Param("id") id: string,
    @Body() dto: UpdateCourierOrderStatusDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.courierService.updateCourierOrderStatus(id, dto, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
    });
  }
}
