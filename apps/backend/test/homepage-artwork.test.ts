import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { validate } from "class-validator";
import {
  HomepageHeroSlideDto,
  PromotionDto,
  UpdateHomepageHeroSlideDto,
  UpdatePromotionDto,
} from "../src/modules/homepage/dto/homepage.dto";
import { HomepageService } from "../src/modules/homepage/homepage.service";
import type { PrismaService } from "../src/prisma/prisma.service";

const desktopUrl = "/homepage/desktop.webp";
const mobileUrl = "/homepage/phone.webp";

test("homepage artwork DTOs keep the desktop image and accept an optional mobile image or a clear", async () => {
  for (const Dto of [
    HomepageHeroSlideDto,
    PromotionDto,
    UpdateHomepageHeroSlideDto,
    UpdatePromotionDto,
  ]) {
    const dto = Object.assign(new Dto(), {
      title: "Mazetto",
      imageUrl: desktopUrl,
      mobileImageUrl: mobileUrl,
    });
    assert.deepEqual(await validate(dto), []);
    Object.assign(dto, { mobileImageUrl: null });
    assert.deepEqual(await validate(dto), []);
    dto.mobileImageUrl = "missing-scheme.webp";
    assert.ok((await validate(dto)).some((error) => error.property === "mobileImageUrl"));
  }
});

test("homepage service round-trips both images and clears the phone crop independently", async () => {
  function table() {
    let record: Record<string, unknown> = {};
    return {
      create: async ({ data }: { data: Record<string, unknown> }) =>
        (record = { ...data, id: "fixture" }),
      update: async ({ data }: { data: Record<string, unknown> }) =>
        (record = { ...record, ...data }),
      findFirst: async () => record,
      findMany: async () => [record],
    };
  }
  const prisma = {
    restaurantTenant: { findMany: async () => [{ id: "tenant-fixture" }] },
    homepageHeroSlide: table(),
    promotion: table(),
    setting: { findMany: async () => [] },
  } as unknown as PrismaService;
  const homepage = new HomepageService(prisma);
  const artwork = { title: "Mazetto", imageUrl: desktopUrl, mobileImageUrl: mobileUrl };
  const hero = await homepage.createHeroSlide(Object.assign(new HomepageHeroSlideDto(), artwork));
  const promo = await homepage.createPromotion(Object.assign(new PromotionDto(), artwork));

  const publicHome = await homepage.getCustomerHome();
  assert.equal(publicHome.heroSlides[0]?.imageUrl, desktopUrl);
  assert.equal(publicHome.promotions[0]?.mobileImageUrl, mobileUrl);
  assert.equal(hero.mobileImageUrl, mobileUrl);
  assert.equal(promo.imageUrl, desktopUrl);

  await homepage.updateHeroSlide(hero.id, { title: "Updated" });
  assert.equal((await homepage.listHeroSlides())[0]?.mobileImageUrl, mobileUrl);
  await homepage.updateHeroSlide(hero.id, { mobileImageUrl: null });
  await homepage.updatePromotion(promo.id, { mobileImageUrl: null });
  const clearedHome = await homepage.getCustomerHome();
  assert.equal(clearedHome.heroSlides[0]?.imageUrl, desktopUrl);
  assert.equal(clearedHome.promotions[0]?.imageUrl, desktopUrl);
  assert.equal(clearedHome.heroSlides[0]?.mobileImageUrl, null);
  assert.equal(clearedHome.promotions[0]?.mobileImageUrl, null);
});
