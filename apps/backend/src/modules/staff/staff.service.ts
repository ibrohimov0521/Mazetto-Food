import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  CashTransferStatus,
  EmployeeStatus,
  Prisma,
  ShiftStatus,
} from "@prisma/client";
import { compare, hash } from "bcryptjs";
import { randomInt } from "node:crypto";
import { assertSeparatedStaffRoles, staffRoleCapabilities } from "../../common/auth/staff-role-separation";
import { isPlatformRoleCode, restaurantUserWhere, resolveBranchScope } from "../../common/auth/access-scope";
import {
  resolveRestaurantScope,
  resolveRestaurantTenantId,
  resolveSoleActiveTenantId,
} from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import { UserAuthCacheService } from "../../common/auth/user-auth-cache.service";
import { normalizeCustomerPhone } from "../customers/customer-phone";
import { KitchenGateway } from "../kitchen/kitchen.gateway";
import type {
  ChangeOwnPasswordDto,
  CreateStaffDto,
  ListStaffDirectoryDto,
  ResetStaffPasswordDto,
  RehireStaffDto,
  UpdateStaffDto,
  UpdateStaffRoleDto,
  UpdateStaffStatusDto,
  TerminateStaffDto,
} from "./dto/staff.dto";
import { branchScopedStaffRoles, type StaffRoleCode } from "./staff-role-codes";

type StaffRecord = Prisma.UserGetPayload<{
  select: typeof staffSelect;
}>;

type BootstrapOwnerInput = {
  name: string;
  email?: string;
  phone?: string;
  password: string;
  activate: boolean;
  branchCodeOrId?: string;
};

type NormalizedStaffLogin = {
  email: string | null;
  phone: string | null;
};

const staffSelect = {
  id: true,
  email: true,
  phone: true,
  displayName: true,
  avatarUrl: true,
  isActive: true,
  telegramUserId: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
  employee: {
    select: {
      id: true,
      branchId: true,
      employeeCode: true,
      telegramUserId: true,
      firstName: true,
      lastName: true,
      status: true,
      hiredAt: true,
      terminatedAt: true,
      branch: {
        select: {
          id: true,
          code: true,
          name: true,
          address: true,
        },
      },
    },
  },
  roles: {
    select: {
      role: {
        select: {
          id: true,
          code: true,
          name: true,
          description: true,
          isBranchScoped: true,
        },
      },
    },
    orderBy: {
      role: {
        name: "asc",
      },
    },
  },
} satisfies Prisma.UserSelect;

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userAuthCache: UserAuthCacheService,
    private readonly kitchenGateway?: KitchenGateway,
  ) {}

  async listStaff(user: AuthenticatedUser) {
    const branchId = resolveBranchScope(user);
    const staff = await this.prisma.user.findMany({
      where: {
        ...(branchId ? { employee: { branchId } } : {}),
        ...restaurantUserWhere,
      },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: this.staffSelect(),
    });

    return staff.map((record) => this.toStaffDto(record));
  }


  async getDirectory(query: ListStaffDirectoryDto, user: AuthenticatedUser) {
    if (query.branchId && query.scope === "BRANCHLESS") {
      throw new BadRequestException("Filial va filialsiz filtrlar birga ishlatilmaydi");
    }
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma, user, query.branchId,
    );
    if (branchId && query.scope === "BRANCHLESS") {
      throw new ForbiddenException("Filialsiz xodimlarni ko‘rish huquqi yo‘q");
    }

    // A legacy User can have roles and memberships at several restaurants.
    // Match and return only this tenant's staff membership and assigned roles.
    const scope = {
      tenantId,
      ...(branchId ? { branchId } : query.scope === "BRANCHLESS" ? { branchId: null } : {}),
      AND: [{ OR: [{ branchId: null }, { branch: { tenantId } }] }],
    } satisfies Prisma.TenantMembershipWhereInput;
    const restaurantRole = { NOT: { code: { startsWith: "PLATFORM_" } } } satisfies Prisma.RoleWhereInput;
    const roleMatch = query.roleCode
      ? { roles: { some: { role: { AND: [restaurantRole, { code: query.roleCode }] } } } }
      : {};
    const search = query.search?.trim();
    const literal = search?.replace(/[\\%_]/g, "\\$&");
    const digits = search && /^[+\d(). -]+$/.test(search) ? search.replace(/\D/g, "") : "";
    const contains = (value: string): Prisma.StringFilter => ({ contains: value, mode: "insensitive" });

    const rows = await this.prisma.user.findMany({
      where: {
        ...(query.staffId ? { id: query.staffId } : {}),
        AND: [
          restaurantUserWhere,
          { tenantMemberships: { some: { ...scope, ...roleMatch } } },
          ...(query.status ? [{ isActive: query.status === "ACTIVE" }] : []),
          ...(literal ? [{ OR: [
            { displayName: contains(literal) },
            { email: contains(literal) },
            { telegramUserId: contains(literal) },
            ...(digits ? [{ phone: { contains: digits } }] : []),
            ...(query.scope !== "BRANCHLESS" ? [{ employee: {
              branch: { tenantId, ...(branchId ? { id: branchId } : {}) },
              OR: [
                { firstName: contains(literal) }, { lastName: contains(literal) },
                { employeeCode: contains(literal) }, { telegramUserId: contains(literal) },
              ],
            } }] : []),
            { tenantMemberships: { some: { ...scope, OR: [
              { branch: { tenantId, name: contains(literal) } },
              { roles: { some: { role: { AND: [restaurantRole, { OR: [
                { name: contains(literal) }, { code: contains(literal) },
              ] }] } } } },
            ] } } },
          ] }] : []),
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: query.offset,
      take: query.limit + 1,
      select: {
        id: true, email: true, phone: true, displayName: true, isActive: true,
        lastLoginAt: true, createdAt: true, updatedAt: true,
        employee: { select: { id: true, branchId: true, employeeCode: true, status: true } },
        tenantMemberships: {
          where: scope,
          select: {
            branch: { select: { id: true, tenantId: true, name: true, code: true } },
            roles: {
              where: { role: restaurantRole },
              select: { role: { select: { id: true, code: true, name: true } } },
              orderBy: { role: { name: "asc" } },
            },
          },
        },
      },
    });

    return {
      items: rows.slice(0, query.limit).flatMap(({ tenantMemberships, employee, ...staff }) => {
        const membership = tenantMemberships[0];
        if (!membership || (membership.branch && membership.branch.tenantId !== tenantId)) return [];
        const directoryBranch = membership.branch
          ? { id: membership.branch.id, code: membership.branch.code, name: membership.branch.name }
          : null;
        return [{
          ...staff,
          directoryBranch,
          employee: employee && directoryBranch?.id === employee.branchId
            ? { ...employee, branch: directoryBranch }
            : null,
          roles: membership.roles.map(({ role }) => role),
        }];
      }),
      hasMore: rows.length > query.limit,
    };
  }

  async getDirectoryOptions(user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(this.prisma, user);
    const [branches, roles] = await Promise.all([
      branchId ? Promise.resolve([]) : this.prisma.branch.findMany({
        where: { tenantId },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, code: true, name: true },
      }),
      this.prisma.role.findMany({
        where: {
          NOT: { code: { startsWith: "PLATFORM_" } },
          tenantMemberships: { some: { membership: {
            tenantId,
            ...(branchId ? { branchId } : {}),
            OR: [{ branchId: null }, { branch: { tenantId } }],
            user: restaurantUserWhere,
          } } },
        },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, code: true, name: true },
      }),
    ]);
    return { branches, roles };
  }

  async getStaff(id: string, user: AuthenticatedUser) {
    const staff = await this.findStaffOrThrow(id);
    await this.assertCanManageStaffRecord(user, staff);

    return this.toStaffDto(staff);
  }

  async createStaff(dto: CreateStaffDto, actor: AuthenticatedUser) {
    const normalized = this.normalizeLogin(dto.email, dto.phone);
    this.assertHasLogin(normalized);
    const roleCodes = this.resolveRequestedRoleCodes(dto);
    await this.assertCanAssignRoles(actor, roleCodes);

    const branchId = await this.resolveBranchForRoles(
      actor,
      roleCodes,
      dto.branchId,
    );
    const passwordHash = await hash(dto.password, 12);

    const user = await this.prisma.$transaction(async (tx) => {
      await this.assertUniqueLogin(tx, normalized);
      const roles = await this.findActiveRoles(tx, roleCodes);
      assertSeparatedStaffRoles(roles);
      const telegramUserId = this.normalizeTelegramUserId(dto.telegramUserId);
      await this.assertUniqueTelegramUserId(tx, telegramUserId);
      const created = await tx.user.create({
        data: {
          displayName: dto.name.trim(),
          email: normalized.email,
          phone: normalized.phone,
          passwordHash,
          isActive: dto.isActive,
          telegramUserId,
        },
      });

      await tx.userRole.createMany({
        data: roles.map((role) => ({
          userId: created.id,
          roleId: role.id,
          assignedById: actor.id,
        })),
      });
      await this.syncEmployee(
        tx,
        created.id,
        branchId,
        dto.name,
        dto.isActive,
        telegramUserId,
      );
      await this.syncTenantMembershipRoles(tx, created.id, roles, branchId, actor.id);
      await this.createAuditLog(tx, actor.id, "STAFF_CREATED", created.id, {
        roleCodes,
        branchId,
        isActive: dto.isActive,
      });

      return tx.user.findUniqueOrThrow({
        where: { id: created.id },
        select: this.staffSelect(),
      });
    });

    return this.toStaffDto(user);
  }

  async updateStaff(id: string, dto: UpdateStaffDto, actor: AuthenticatedUser) {
    const existing = await this.findStaffOrThrow(id);
    await this.assertCanManageStaffRecord(actor, existing);

    const normalized = this.normalizeLogin(dto.email, dto.phone);
    const nextEmail =
      dto.email !== undefined ? normalized.email : existing.email;
    const nextPhone =
      dto.phone !== undefined ? normalized.phone : existing.phone;

    this.assertHasLogin({ email: nextEmail, phone: nextPhone });

    const currentRoleCodes = this.roleCodesFromStaff(existing);
    const nextTelegramUserId =
      dto.telegramUserId === undefined
        ? existing.telegramUserId
        : this.normalizeTelegramUserId(dto.telegramUserId);
    const nextBranchId =
      dto.branchId === undefined
        ? (existing.employee?.branchId ?? null)
        : await this.resolveBranchForRoles(
            actor,
            currentRoleCodes,
            dto.branchId,
          );

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.expectedUpdatedAt !== undefined) {
        const expected = new Date(dto.expectedUpdatedAt);
        if (!Number.isFinite(expected.getTime()) || expected.toISOString() !== dto.expectedUpdatedAt) throw new BadRequestException("Xodim versiyasi noto‘g‘ri");
        const locked = await tx.user.updateMany({where:{id,updatedAt:expected},data:{updatedAt:new Date(Math.max(Date.now(),expected.getTime()+1))}});
        if (locked.count !== 1) throw new ConflictException("Xodim boshqa joyda o‘zgargan. Ro‘yxatni yangilang.");
      }
      await this.assertUniqueLogin(
        tx,
        { email: nextEmail, phone: nextPhone },
        id,
      );
      await this.assertUniqueTelegramUserId(tx, nextTelegramUserId, id);

      await tx.user.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { displayName: dto.name.trim() } : {}),
          ...(dto.email !== undefined ? { email: nextEmail } : {}),
          ...(dto.phone !== undefined ? { phone: nextPhone } : {}),
          ...(dto.telegramUserId !== undefined
            ? { telegramUserId: nextTelegramUserId }
            : {}),
        },
      });

      if (
        dto.name !== undefined ||
        dto.branchId !== undefined ||
        dto.telegramUserId !== undefined
      ) {
        await this.syncEmployee(
          tx,
          id,
          nextBranchId,
          dto.name ?? existing.displayName ?? nextEmail ?? nextPhone ?? "Staff",
          existing.isActive,
          dto.telegramUserId === undefined
            ? undefined
            : this.normalizeTelegramUserId(dto.telegramUserId),
        );
      }

      await this.createAuditLog(tx, actor.id, "STAFF_UPDATED", id, {
        branchId: nextBranchId,
        emailChanged: dto.email !== undefined,
        phoneChanged: dto.phone !== undefined,
        nameChanged: dto.name !== undefined,
        telegramUserIdChanged: dto.telegramUserId !== undefined,
      });

      return tx.user.findUniqueOrThrow({
        where: { id },
        select: this.staffSelect(),
      });
    });

    /*
     * Ruxsat keshini darhol bekor qilamiz (PHASE 6 H8).
     *
     * Bo'lmasa o'zgarish 30 soniyagacha kechikardi. Bu XAVFSIZLIK sharti
     * emas — TTL baribir eskirtiradi — lekin bloklangan xodim yarim
     * daqiqa ishlashda davom etishi operatsion jihatdan yomon.
     */
    await this.invalidateUserAccess(id);
    return this.toStaffDto(updated);
  }

  async updateRole(
    id: string,
    dto: UpdateStaffRoleDto,
    actor: AuthenticatedUser,
  ) {
    const existing = await this.findStaffOrThrow(id);
    await this.assertCanManageStaffRecord(actor, existing);
    this.assertNotTerminated(existing, "rolini o'zgartirish");
    const roleCodes = this.resolveRequestedRoleCodes(dto);
    await this.assertCanAssignRoles(actor, roleCodes);

    const branchId = await this.resolveBranchForRoles(
      actor,
      roleCodes,
      dto.branchId ?? existing.employee?.branchId ?? null,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.assertCanRemoveCurrentSuperAdmin(
        existing,
        !roleCodes.includes("SUPER_ADMIN"),
        tx,
      );
      const roles = await this.findActiveRoles(tx, roleCodes);
      assertSeparatedStaffRoles(roles);
      if (roles.some((role) => staffRoleCapabilities(
        role.code, role.permissions?.map(({ permission }) => permission.code) ?? [],
      ).management)) {
        // Keep workers able to close or reconcile a drawer before reassigning them.
        await this.assertNoOpenFinancialDuties(existing.employee?.id, tx);
      }

      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.userRole.createMany({
        data: roles.map((role) => ({
          userId: id,
          roleId: role.id,
          assignedById: actor.id,
        })),
      });
      await this.syncEmployee(
        tx,
        id,
        branchId,
        existing.displayName ?? existing.email ?? existing.phone ?? "Staff",
        existing.isActive,
      );
      await this.syncTenantMembershipRoles(tx, id, roles, branchId, actor.id);
      await this.revokeUserSessions(tx, id);
      await this.createAuditLog(tx, actor.id, "STAFF_ROLE_CHANGED", id, {
        roleCodes,
        branchId,
      });

      return tx.user.findUniqueOrThrow({
        where: { id },
        select: this.staffSelect(),
      });
    });

    // Rol va holat o'zgarishi eng muhim ikki holat: bloklangan yoki roli
    // tushirilgan xodim kesh eskirguncha ishlashda davom etardi.
    await this.invalidateUserAccess(id);
    return this.toStaffDto(updated);
  }

  async updateStatus(
    id: string,
    dto: UpdateStaffStatusDto,
    actor: AuthenticatedUser,
  ) {
    const existing = await this.findStaffOrThrow(id);
    await this.assertCanManageStaffRecord(actor, existing);
    this.assertNotTerminated(existing, "holatini o'zgartirish");

    const updated = await this.prisma.$transaction(async (tx) => {
      if (!dto.isActive) {
        await this.assertCanRemoveCurrentSuperAdmin(existing, true, tx);
      }
      await tx.user.update({
        where: { id },
        data: { isActive: dto.isActive },
      });

      if (existing.employee) {
        await tx.employee.update({
          where: { id: existing.employee.id },
          data: {
            status: dto.isActive
              ? EmployeeStatus.ACTIVE
              : EmployeeStatus.SUSPENDED,
            terminatedAt: null,
          },
        });
      }

      if (!dto.isActive) {
        await this.revokeUserSessions(tx, id);
      }

      await this.createAuditLog(
        tx,
        actor.id,
        dto.isActive ? "STAFF_ACTIVATED" : "STAFF_BLOCKED",
        id,
        {
          isActive: dto.isActive,
        },
      );

      return tx.user.findUniqueOrThrow({
        where: { id },
        select: this.staffSelect(),
      });
    });

    // Rol va holat o'zgarishi eng muhim ikki holat: bloklangan yoki roli
    // tushirilgan xodim kesh eskirguncha ishlashda davom etardi.
    await this.invalidateUserAccess(id);
    return this.toStaffDto(updated);
  }

  async deleteStaff(id: string, actor: AuthenticatedUser) {
    const existing = await this.findStaffOrThrow(id);
    await this.assertCanManageStaffRecord(actor, existing);
    if (id === actor.id) {
      throw new BadRequestException(
        "O'zingizning accountingizni o'chira olmaysiz",
      );
    }
    await this.assertNoOpenFinancialDuties(existing.employee?.id);
    if (
      existing.employee &&
      existing.employee.status !== EmployeeStatus.TERMINATED
    ) {
      throw new BadRequestException(
        "Tarixli xodim loginini o'chirishdan oldin uni ishdan bo'shating",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await this.assertCanRemoveCurrentSuperAdmin(existing, true, tx);
      await this.createAuditLog(tx, actor.id, "STAFF_DELETED", id, {
        displayName: existing.displayName,
        email: existing.email,
      });
      await tx.user.delete({ where: { id } });
    });
    await this.invalidateUserAccess(id);
    return { deleted: true, id };
  }

  async deleteStaffBulk(ids: string[], actor: AuthenticatedUser, expectedVersions?: Record<string,string>) {
    const uniqueIds = [...new Set((ids ?? []).filter((id) => typeof id === "string" && id.trim()))];
    if (!uniqueIds.length) throw new BadRequestException("Kamida bitta xodim tanlanishi kerak");
    const staffRecords = await Promise.all(
      uniqueIds.map((id) => this.findStaffOrThrow(id)),
    );
    for (const staff of staffRecords) {
      await this.assertCanManageStaffRecord(actor, staff);
      if (staff.id === actor.id) {
        throw new BadRequestException("O'zingizning accountingizni o'chira olmaysiz");
      }
      await this.assertNoOpenFinancialDuties(staff.employee?.id);
      if (
        staff.employee &&
        staff.employee.status !== EmployeeStatus.TERMINATED
      ) {
        throw new BadRequestException(
          "Tarixli xodim loginini o'chirishdan oldin uni ishdan bo'shating",
        );
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await this.assertCanRemoveActiveSuperAdmins(uniqueIds, tx);
      if(expectedVersions!==undefined){
        if(!expectedVersions || typeof expectedVersions!=="object")throw new ConflictException("Xodim versiyalari yo‘q");
        for(const staff of staffRecords){
          const revision=expectedVersions[staff.id];
          if(!Object.hasOwn(expectedVersions,staff.id)||typeof revision!=="string"||staff.updatedAt.toISOString()!==revision)throw new ConflictException("Xodim o‘zgargan. Ro‘yxatni yangilang.");
          const expected=new Date(revision);
          const locked=await tx.user.updateMany({where:{id:staff.id,updatedAt:expected},data:{updatedAt:new Date(Math.max(Date.now(),expected.getTime()+1))}});
          if(locked.count!==1)throw new ConflictException("Xodim o‘zgargan. Ro‘yxatni yangilang.");
        }
      }
      for (const staff of staffRecords) {
        await this.createAuditLog(tx, actor.id, "STAFF_DELETED", staff.id, {
          displayName: staff.displayName,
          email: staff.email,
        });
        await tx.user.delete({ where: { id: staff.id } });
      }
    });
    await Promise.all(staffRecords.map((staff) => this.invalidateUserAccess(staff.id)));
    return { deleted: true, count: uniqueIds.length, ids: uniqueIds };
  }

  async terminateStaff(
    id: string,
    dto: TerminateStaffDto,
    actor: AuthenticatedUser,
  ) {
    const existing = await this.findStaffOrThrow(id);
    await this.assertCanManageStaffRecord(actor, existing);
    if (id === actor.id) {
      throw new BadRequestException("O'zingizni ishdan bo'shata olmaysiz");
    }
    if (!existing.employee) {
      throw new BadRequestException(
        "Bu account xodim yozuviga biriktirilmagan",
      );
    }
    await this.assertNoOpenFinancialDuties(existing.employee.id);

    const terminatedAt = dto.terminatedAt
      ? new Date(dto.terminatedAt)
      : new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.assertCanRemoveCurrentSuperAdmin(existing, true, tx);
      await tx.user.update({ where: { id }, data: { isActive: false } });
      await tx.employee.update({
        where: { id: existing.employee!.id },
        data: { status: EmployeeStatus.TERMINATED, terminatedAt },
      });
      await this.revokeUserSessions(tx, id);
      await this.createAuditLog(tx, actor.id, "STAFF_TERMINATED", id, {
        employeeId: existing.employee!.id,
        terminatedAt: terminatedAt.toISOString(),
        reason: dto.reason.trim(),
      });
      return tx.user.findUniqueOrThrow({
        where: { id },
        select: this.staffSelect(),
      });
    });
    await this.invalidateUserAccess(id);
    return this.toStaffDto(updated);
  }

  async rehireStaff(id: string, dto: RehireStaffDto, actor: AuthenticatedUser) {
    const existing = await this.findStaffOrThrow(id);
    await this.assertCanManageStaffRecord(actor, existing);
    if (!existing.employee) {
      throw new BadRequestException(
        "Bu account xodim yozuviga biriktirilmagan",
      );
    }
    if (existing.employee.status !== EmployeeStatus.TERMINATED) {
      throw new BadRequestException("Faqat ishdan ketgan xodim qayta olinadi");
    }
    if (!existing.employee.branchId) {
      throw new BadRequestException(
        "Qayta ishga olishdan oldin xodimga filial biriktiring",
      );
    }

    const hiredAt = dto.hiredAt ? new Date(dto.hiredAt) : new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { isActive: true } });
      await tx.employee.update({
        where: { id: existing.employee!.id },
        data: {
          status: EmployeeStatus.ACTIVE,
          hiredAt,
          terminatedAt: null,
        },
      });
      await this.revokeUserSessions(tx, id);
      await this.createAuditLog(tx, actor.id, "STAFF_REHIRED", id, {
        employeeId: existing.employee!.id,
        hiredAt: hiredAt.toISOString(),
        reason: dto.reason.trim(),
      });
      return tx.user.findUniqueOrThrow({
        where: { id },
        select: this.staffSelect(),
      });
    });
    await this.invalidateUserAccess(id);
    return this.toStaffDto(updated);
  }

  async resetPassword(
    id: string,
    dto: ResetStaffPasswordDto,
    actor: AuthenticatedUser,
  ) {
    const existing = await this.findStaffOrThrow(id);
    await this.assertCanManageStaffRecord(actor, existing);

    if (
      this.hasRole(existing, "SUPER_ADMIN") &&
      !actor.roles.includes("SUPER_ADMIN")
    ) {
      throw new ForbiddenException(
        "Only SUPER_ADMIN can reset a SUPER_ADMIN password",
      );
    }

    const passwordHash = await hash(dto.newPassword, 12);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          credentialVersion: { increment: 1 },
        },
      });
      await this.revokeUserSessions(tx, id);
      await this.createAuditLog(tx, actor.id, "STAFF_PASSWORD_RESET", id, {});
    });

    /*
     * Ruxsat keshini darhol bekor qilamiz (PHASE 6 H8).
     *
     * Bo'lmasa o'zgarish 30 soniyagacha kechikardi. Bu XAVFSIZLIK sharti
     * emas — TTL baribir eskirtiradi — lekin bloklangan xodim yarim
     * daqiqa ishlashda davom etishi operatsion jihatdan yomon.
     */
    await this.invalidateUserAccess(id);
    return { changed: true };
  }

  async changeOwnPassword(dto: ChangeOwnPasswordDto, user: AuthenticatedUser) {
    if (dto.newPassword !== dto.confirmation) {
      throw new BadRequestException("Password confirmation does not match");
    }
    if (dto.newPassword === dto.currentPassword) {
      throw new BadRequestException("New password must differ from current password");
    }

    const existing = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, passwordHash: true, isActive: true },
    });

    if (!existing?.isActive || !existing.passwordHash) {
      throw new UnauthorizedException("User is not active");
    }

    const currentMatches = await compare(
      dto.currentPassword,
      existing.passwordHash,
    );

    if (!currentMatches) {
      throw new UnauthorizedException("Current password is invalid");
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: await hash(dto.newPassword, 12),
          credentialVersion: { increment: 1 },
        },
      });
      await this.revokeUserSessions(tx, user.id);
      await this.createAuditLog(
        tx,
        user.id,
        "STAFF_OWN_PASSWORD_CHANGED",
        user.id,
        {},
      );
    });

    /*
     * Ruxsat keshini darhol bekor qilamiz (PHASE 6 H8).
     *
     * Bo'lmasa o'zgarish 30 soniyagacha kechikardi. Bu XAVFSIZLIK sharti
     * emas — TTL baribir eskirtiradi — lekin bloklangan xodim yarim
     * daqiqa ishlashda davom etishi operatsion jihatdan yomon.
     */
    await this.invalidateUserAccess(user.id);
    return { changed: true };
  }

  async bootstrapSuperAdmin(input: BootstrapOwnerInput) {
    const normalized = this.normalizeLogin(input.email, input.phone);
    this.assertHasLogin(normalized);
    const passwordHash = await hash(input.password, 12);

    const user = await this.prisma.$transaction(async (tx) => {
      const role = await this.findActiveRole(tx, "SUPER_ADMIN");
      const branchId = input.branchCodeOrId
        ? await this.resolveBootstrapBranch(tx, input.branchCodeOrId)
        : null;
      const existing = await tx.user.findFirst({
        where: {
          OR: this.loginWhere(normalized),
        },
        select: this.staffSelect(),
      });

      if (existing) {
        await tx.user.update({
          where: { id: existing.id },
          data: {
            displayName: input.name.trim(),
            ...(normalized.email ? { email: normalized.email } : {}),
            ...(normalized.phone ? { phone: normalized.phone } : {}),
            passwordHash,
            credentialVersion: { increment: 1 },
            ...(input.activate ? { isActive: true } : {}),
          },
        });
        await tx.userRole.deleteMany({ where: { userId: existing.id } });
        await tx.userRole.create({
          data: {
            userId: existing.id,
            roleId: role.id,
          },
        });
        await this.syncEmployee(
          tx,
          existing.id,
          branchId,
          input.name,
          input.activate ? true : existing.isActive,
        );
        await this.syncTenantMembershipRoles(tx, existing.id, [role], branchId, existing.id);
        await this.revokeUserSessions(tx, existing.id);
        await this.createAuditLog(
          tx,
          existing.id,
          "STAFF_BOOTSTRAP_SUPER_ADMIN_RESET",
          existing.id,
          {
            branchId,
            activated: input.activate,
          },
        );

        return tx.user.findUniqueOrThrow({
          where: { id: existing.id },
          select: this.staffSelect(),
        });
      }

      await this.assertUniqueLogin(tx, normalized);
      const created = await tx.user.create({
        data: {
          displayName: input.name.trim(),
          email: normalized.email,
          phone: normalized.phone,
          passwordHash,
          isActive: true,
        },
      });
      await tx.userRole.create({
        data: {
          userId: created.id,
          roleId: role.id,
        },
      });
      await this.syncEmployee(tx, created.id, branchId, input.name, true);
      await this.syncTenantMembershipRoles(tx, created.id, [role], branchId, created.id);
      await this.createAuditLog(
        tx,
        created.id,
        "STAFF_BOOTSTRAP_SUPER_ADMIN_CREATED",
        created.id,
        {
          branchId,
        },
      );

      return tx.user.findUniqueOrThrow({
        where: { id: created.id },
        select: this.staffSelect(),
      });
    });

    await this.invalidateUserAccess(user.id);
    return this.toStaffDto(user);
  }

  private async syncTenantMembershipRoles(
    tx: Prisma.TransactionClient,
    userId: string,
    roles: { id: string; code: string }[],
    branchId: string | null,
    assignedById: string,
  ): Promise<void> {
    if (roles.some((role) => isPlatformRoleCode(role.code))) {
      throw new ForbiddenException("Platform roles cannot be assigned to restaurant memberships");
    }

    const branch = branchId
      ? await tx.branch.findUnique({
          where: { id: branchId },
          select: { tenantId: true },
        })
      : null;
    if (branchId && !branch) throw new NotFoundException("Branch not found");
    const tenantId = branch?.tenantId ?? await resolveSoleActiveTenantId(tx);

    let membership = await tx.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      select: { id: true },
    });
    if (!membership) {
      membership = await tx.tenantMembership.create({
        data: { tenantId, userId, branchId, status: "ACTIVE" },
        select: { id: true },
      });
    } else {
      await tx.tenantMembership.update({
        where: { id: membership.id },
        data: { branchId },
      });
    }

    await tx.tenantMembershipRole.deleteMany({
      where: { membershipId: membership.id },
    });
    if (roles.length) {
      await tx.tenantMembershipRole.createMany({
        data: roles.map((role) => ({
          membershipId: membership!.id,
          roleId: role.id,
          assignedById,
        })),
      });
    }
  }

  private async invalidateUserAccess(userId: string): Promise<void> {
    await this.userAuthCache.invalidate(userId);
    this.kitchenGateway?.disconnectStaffUser(userId);
  }

  private staffSelect() {
    return staffSelect;
  }

  private toStaffDto(staff: StaffRecord) {
    return {
      id: staff.id,
      email: staff.email,
      phone: staff.phone,
      telegramUserId: staff.telegramUserId,
      displayName: staff.displayName,
      avatarUrl: staff.avatarUrl,
      isActive: staff.isActive,
      lastLoginAt: staff.lastLoginAt,
      createdAt: staff.createdAt,
      updatedAt: staff.updatedAt,
      employee: staff.employee,
      roles: staff.roles.map((userRole) => userRole.role),
    };
  }

  private async findStaffOrThrow(id: string): Promise<StaffRecord> {
    const staff = await this.prisma.user.findUnique({
      where: { id },
      select: this.staffSelect(),
    });

    if (!staff) {
      throw new NotFoundException("Staff user not found");
    }

    return staff;
  }

  private normalizeLogin(
    email?: string | null,
    phone?: string | null,
  ): NormalizedStaffLogin {
    const normalizedEmail =
      email === undefined ? null : this.normalizeEmail(email);
    const normalizedPhone =
      phone === undefined ? null : this.normalizePhone(phone);

    return {
      email: normalizedEmail,
      phone: normalizedPhone,
    };
  }

  private normalizeEmail(email?: string | null): string | null {
    const value = email?.trim().toLowerCase();
    return value ? value : null;
  }

  private normalizePhone(phone?: string | null): string | null {
    const value = phone?.trim();
    return value ? normalizeCustomerPhone(value) : null;
  }

  private normalizeTelegramUserId(value?: string | null): string | null {
    const normalized = value?.trim();
    if (!normalized) return null;
    if (!/^\d{3,20}$/.test(normalized)) {
      throw new BadRequestException("Telegram foydalanuvchi ID raqam bo'lishi kerak");
    }
    return normalized;
  }

  private assertHasLogin(login: NormalizedStaffLogin): void {
    if (!login.email && !login.phone) {
      throw new BadRequestException("Email or phone is required");
    }
  }

  private async assertUniqueLogin(
    tx: Prisma.TransactionClient,
    login: NormalizedStaffLogin,
    exceptUserId?: string,
  ): Promise<void> {
    const where = this.loginWhere(login);

    if (where.length === 0) {
      return;
    }

    const duplicate = await tx.user.findFirst({
      where: {
        ...(exceptUserId ? { id: { not: exceptUserId } } : {}),
        OR: where,
      },
      select: { id: true },
    });

    if (duplicate) {
      throw new ConflictException(
        "Email or phone is already used by another staff account",
      );
    }
  }

  private async assertUniqueTelegramUserId(
    tx: Prisma.TransactionClient,
    telegramUserId: string | null,
    exceptUserId?: string,
  ): Promise<void> {
    if (!telegramUserId) {
      return;
    }

    const [duplicateUser, duplicateEmployee] = await Promise.all([
      tx.user.findFirst({
        where: {
          telegramUserId,
          ...(exceptUserId ? { id: { not: exceptUserId } } : {}),
        },
        select: { id: true },
      }),
      tx.employee.findFirst({
        where: {
          telegramUserId,
          ...(exceptUserId
            ? { OR: [{ userId: null }, { userId: { not: exceptUserId } }] }
            : {}),
        },
        select: { id: true },
      }),
    ]);

    if (duplicateUser || duplicateEmployee) {
      throw new ConflictException(
        "Telegram foydalanuvchi ID boshqa xodimga biriktirilgan",
      );
    }
  }

  private loginWhere(login: NormalizedStaffLogin) {
    return [
      ...(login.email ? [{ email: login.email }] : []),
      ...(login.phone ? [{ phone: login.phone }] : []),
    ];
  }

  private async findActiveRole(
    tx: Prisma.TransactionClient,
    code: StaffRoleCode,
  ) {
    const roles = await this.findActiveRoles(tx, [code]);
    const role = roles[0];

    if (!role) {
      throw new NotFoundException(`Role ${code} is not available`);
    }

    return role;
  }

  private async findActiveRoles(tx: Prisma.TransactionClient, codes: string[]) {
    const roles = await tx.role.findMany({
      where: { code: { in: codes }, isActive: true },
      select: {
        id: true,
        code: true,
        isBranchScoped: true,
        permissions: { select: { permission: { select: { code: true } } } },
      },
    });

    const found = new Set(roles.map((role) => role.code));
    const missing = codes.filter((code) => !found.has(code));

    if (missing.length) {
      throw new NotFoundException(
        `Role ${missing.join(", ")} is not available`,
      );
    }

    return codes.map((code) => roles.find((role) => role.code === code)!);
  }

  private async assertCanAssignRoles(
    actor: AuthenticatedUser,
    roleCodes: string[],
  ): Promise<void> {
    if (roleCodes.some(isPlatformRoleCode)) {
      throw new ForbiddenException("Platform roles are managed through the BestTeam owner console");
    }
    if (
      roleCodes.includes("SUPER_ADMIN") &&
      !actor.roles.includes("SUPER_ADMIN")
    ) {
      throw new ForbiddenException("Only SUPER_ADMIN can assign SUPER_ADMIN");
    }

    const roles = await this.findRoleScopes(roleCodes);
    const hasCustomRole = roles.some((role) => !role.isSystem);

    if (!actor.roles.includes("SUPER_ADMIN") && hasCustomRole) {
      throw new ForbiddenException(
        "Only SUPER_ADMIN can assign custom staff roles",
      );
    }

    const hasGlobalRole = roles.some(
      (role) =>
        !role.isBranchScoped &&
        !branchScopedStaffRoles.has(role.code as StaffRoleCode),
    );

    if (!actor.roles.includes("SUPER_ADMIN") && hasGlobalRole) {
      throw new ForbiddenException(
        "Only SUPER_ADMIN can assign global staff roles",
      );
    }
  }

  private async resolveBranchForRoles(
    actor: AuthenticatedUser,
    roleCodes: string[],
    requestedBranchId?: string | null,
  ): Promise<string | null> {
    const branchId = requestedBranchId?.trim() || null;
    const roles = await this.findRoleScopes(roleCodes);

    if (
      roles.some(
        (role) =>
          role.isBranchScoped ||
          branchScopedStaffRoles.has(role.code as StaffRoleCode),
      )
    ) {
      const resolvedBranchId = resolveBranchScope(actor, branchId ?? undefined);

      if (!resolvedBranchId) {
        throw new BadRequestException(
          "Branch-scoped staff roles require an assigned branch",
        );
      }

      await this.assertBranchExists(resolvedBranchId, actor);
      return resolvedBranchId;
    }

    if (!branchId) {
      return null;
    }

    resolveBranchScope(actor, branchId);
    await this.assertBranchExists(branchId, actor);
    return branchId;
  }

  private async resolveBootstrapBranch(
    tx: Prisma.TransactionClient,
    branchCodeOrId: string,
  ): Promise<string> {
    const branch = await tx.branch.findFirst({
      where: {
        OR: [
          { id: branchCodeOrId },
          { code: branchCodeOrId.trim().toUpperCase() },
        ],
      },
      select: { id: true },
    });

    if (!branch) {
      throw new NotFoundException("Bootstrap branch was not found");
    }

    return branch.id;
  }

  private async assertBranchExists(
    branchId: string,
    actor: AuthenticatedUser,
  ): Promise<void> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { id: true, tenantId: true },
    });

    if (!branch) {
      throw new NotFoundException("Branch not found");
    }

    const actorTenantId = await this.resolveActorTenantId(actor);
    if (branch.tenantId !== actorTenantId) {
      throw new ForbiddenException(
        "Cannot assign staff to a branch owned by another restaurant",
      );
    }
    resolveBranchScope(actor, branchId);
  }

  private resolveActorTenantId(actor: AuthenticatedUser): Promise<string> {
    return resolveRestaurantTenantId(this.prisma, actor);
  }

  private requireSingleActiveTenantId(): Promise<string> {
    return resolveSoleActiveTenantId(this.prisma);
  }

  private async assertCanManageStaffRecord(
    actor: AuthenticatedUser,
    staff: StaffRecord,
  ): Promise<void> {
    if (staff.roles.some(({ role }) => isPlatformRoleCode(role.code))) {
      throw new ForbiddenException("Platform accounts are managed through the BestTeam owner console");
    }

    if (
      this.hasRole(staff, "SUPER_ADMIN") &&
      !actor.roles.includes("SUPER_ADMIN")
    ) {
      throw new ForbiddenException(
        "Only SUPER_ADMIN can manage SUPER_ADMIN accounts",
      );
    }

    const actorTenantId = await this.resolveActorTenantId(actor);
    const targetBranchId = staff.employee?.branchId;
    if (!targetBranchId) {
      if (!actor.roles.includes("SUPER_ADMIN")) {
        throw new ForbiddenException(
          "Cannot manage global staff from a branch-scoped account",
        );
      }
      if ((await this.requireSingleActiveTenantId()) !== actorTenantId) {
        throw new ForbiddenException(
          "Unassigned staff requires a single unambiguous restaurant tenant",
        );
      }
      return;
    }

    const targetBranch = await this.prisma.branch.findUnique({
      where: { id: targetBranchId },
      select: { tenantId: true },
    });
    if (!targetBranch) {
      throw new NotFoundException("Branch not found");
    }
    if (targetBranch.tenantId !== actorTenantId) {
      throw new ForbiddenException(
        "Cannot manage staff from another restaurant",
      );
    }
    resolveBranchScope(actor, targetBranchId);
  }

  private async assertCanRemoveCurrentSuperAdmin(
    staff: StaffRecord,
    wouldRemoveActiveSuperAdmin: boolean,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (!wouldRemoveActiveSuperAdmin) return;

    await this.lockSuperAdminRole(tx);
    const targetSuperAdminCount = await tx.user.count({
      where: {
        id: staff.id,
        isActive: true,
        roles: {
          some: {
            role: {
              code: "SUPER_ADMIN",
              isActive: true,
            },
          },
        },
      },
    });
    if (targetSuperAdminCount === 0) return;

    await this.assertAtLeastOneActiveSuperAdminRemains(1, tx);
  }

  private async assertCanRemoveActiveSuperAdmins(
    userIds: string[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await this.lockSuperAdminRole(tx);
    const countToRemove = await tx.user.count({
      where: {
        id: { in: userIds },
        isActive: true,
        roles: {
          some: {
            role: {
              code: "SUPER_ADMIN",
              isActive: true,
            },
          },
        },
      },
    });
    await this.assertAtLeastOneActiveSuperAdminRemains(countToRemove, tx);
  }

  private async lockSuperAdminRole(tx: Prisma.TransactionClient): Promise<void> {
    const [superAdminRole] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id"
      FROM "roles"
      WHERE "code" = 'SUPER_ADMIN'
      FOR UPDATE
    `;
    if (!superAdminRole) {
      throw new BadRequestException("SUPER_ADMIN role is not configured");
    }
  }

  private async assertAtLeastOneActiveSuperAdminRemains(
    countToRemove: number,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (countToRemove <= 0) return;

    const activeSuperAdmins = await tx.user.count({
      where: {
        isActive: true,
        roles: {
          some: {
            role: {
              code: "SUPER_ADMIN",
              isActive: true,
            },
          },
        },
      },
    });
    if (activeSuperAdmins - countToRemove < 1) {
      throw new BadRequestException(
        "At least one active SUPER_ADMIN account must remain",
      );
    }
  }

  private hasRole(staff: StaffRecord, roleCode: string): boolean {
    return staff.roles.some((userRole) => userRole.role.code === roleCode);
  }

  private async assertNoOpenFinancialDuties(
    employeeId?: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    if (!employeeId) return;

    const [openShift, pendingTransfer] = await Promise.all([
      tx.shift.findFirst({
        where: { employeeId, status: ShiftStatus.OPEN },
        select: { id: true, shiftNumber: true },
      }),
      tx.cashTransfer.findFirst({
        where: {
          status: CashTransferStatus.PENDING,
          OR: [{ fromShift: { employeeId } }, { toShift: { employeeId } }],
        },
        select: { id: true },
      }),
    ]);

    if (openShift) {
      throw new BadRequestException(
        `Xodimning #${openShift.shiftNumber} ochiq smenasi bor. Avval pulni topshirib smenani yoping.`,
      );
    }
    if (pendingTransfer) {
      throw new BadRequestException(
        "Xodimda tasdiqlanmagan pul topshiruvi bor. Avval uni qabul qiling yoki rad eting.",
      );
    }
  }

  private primaryRoleCode(staff: StaffRecord): string {
    const roleCode = this.roleCodesFromStaff(staff)[0];

    if (!roleCode) {
      throw new BadRequestException(
        "Staff user does not have a manageable role",
      );
    }

    return roleCode;
  }

  private roleCodesFromStaff(staff: StaffRecord): string[] {
    return staff.roles.map((userRole) => userRole.role.code);
  }

  private resolveRequestedRoleCodes(dto: {
    roleCode?: string;
    roleCodes?: string[];
  }): string[] {
    const requested = dto.roleCodes?.length
      ? dto.roleCodes
      : dto.roleCode
        ? [dto.roleCode]
        : [];
    const unique = [...new Set(requested)];

    if (!unique.length) {
      throw new BadRequestException("At least one staff role is required");
    }

    return unique;
  }

  private async findRoleScopes(codes: string[]) {
    const roles = await this.prisma.role.findMany({
      where: { code: { in: codes }, isActive: true },
      select: { code: true, isBranchScoped: true, isSystem: true },
    });
    const found = new Set(roles.map((role) => role.code));
    const missing = codes.filter((code) => !found.has(code));
    if (missing.length) {
      throw new NotFoundException(
        `Role ${missing.join(", ")} is not available`,
      );
    }
    return roles;
  }

  private async syncEmployee(
    tx: Prisma.TransactionClient,
    userId: string,
    branchId: string | null,
    displayName: string,
    isActive: boolean,
    telegramUserId?: string | null,
  ): Promise<void> {
    const existing = await tx.employee.findUnique({
      where: { userId },
      select: { id: true, employeeCode: true, status: true },
    });
    const inheritedTelegramUserId =
      telegramUserId === undefined
        ? (
            await tx.user.findUnique({
              where: { id: userId },
              select: { telegramUserId: true },
            })
          )?.telegramUserId
        : telegramUserId;

    if (!branchId) {
      if (existing) {
        await tx.employee.update({
          where: { id: existing.id },
          data: {
            userId: null,
            telegramUserId: null,
            status: EmployeeStatus.INACTIVE,
            terminatedAt: null,
          },
        });
      }

      return;
    }

    const name = this.splitDisplayName(displayName);

    if (existing) {
      await tx.employee.update({
        where: { id: existing.id },
        data: {
          branchId,
          firstName: name.firstName,
          lastName: name.lastName,
          ...(telegramUserId !== undefined ? { telegramUserId } : {}),
          ...(existing.status === EmployeeStatus.TERMINATED
            ? {}
            : {
                status: isActive
                  ? EmployeeStatus.ACTIVE
                  : EmployeeStatus.SUSPENDED,
                terminatedAt: null,
              }),
        },
      });
      return;
    }

    await tx.employee.create({
      data: {
        branchId,
        userId,
        telegramUserId: inheritedTelegramUserId ?? null,
        employeeCode: this.createEmployeeCode(),
        firstName: name.firstName,
        lastName: name.lastName,
        status: isActive ? EmployeeStatus.ACTIVE : EmployeeStatus.SUSPENDED,
        hiredAt: new Date(),
        terminatedAt: null,
      },
    });
  }

  private splitDisplayName(displayName: string) {
    const parts = displayName.trim().split(/\s+/).filter(Boolean);
    return {
      firstName: parts[0] ?? "Staff",
      lastName: parts.slice(1).join(" ") || null,
    };
  }

  private assertNotTerminated(staff: StaffRecord, action: string): void {
    if (staff.employee?.status === EmployeeStatus.TERMINATED) {
      throw new BadRequestException(
        `Ishdan ketgan xodim ${action} mumkin emas. Avval qayta ishga olish amalini bajaring.`,
      );
    }
  }

  private createEmployeeCode(): string {
    return `STF-${Date.now().toString(36).toUpperCase()}-${randomInt(1000, 10000)}`;
  }

  private revokeUserSessions(tx: Prisma.TransactionClient, userId: string) {
    return tx.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private createAuditLog(
    tx: Prisma.TransactionClient,
    userId: string | null,
    action: string,
    entityId: string,
    metadata: Prisma.InputJsonValue,
  ) {
    return tx.auditLog.create({
      data: {
        userId,
        action,
        entity: "User",
        entityId,
        metadata,
      },
    });
  }
}
