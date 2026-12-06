import {
  Controller,
  Get,
  Res,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Response } from "express";
import { PERMISSIONS } from "../../common/auth/permissions";
import { Permissions } from "../../common/decorators/permissions.decorator";

const previewFilename = "Mazetto-Staff-preview.apk";
const previewSha256 = "831993de133899c950357d964eaf34b318b22d293822075ff89c8bca81e8609d";
const bundledPreviewPath = join(__dirname, "assets", previewFilename);

@Controller("staff-apps")
export class StaffDownloadsController {
  private preview: Buffer | undefined;

  @Get("android/preview.apk")
  @Permissions(PERMISSIONS.ADMIN_ACCESS)
  async downloadPreview(@Res() response: Response): Promise<void> {
    const apk = (this.preview ??= await this.readVerifiedPreview());
    response
      .set({
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="${previewFilename}"`,
        "Content-Length": String(apk.length),
        "Content-Type": "application/vnd.android.package-archive",
        "X-Content-Type-Options": "nosniff",
      })
      .end(apk);
  }

  private async readVerifiedPreview(): Promise<Buffer> {
    const previewPath = process.env.MAZETTO_ANDROID_PREVIEW_APK_PATH?.trim() || bundledPreviewPath;
    const apk = await readFile(previewPath).catch(() => null);
    if (!apk || createHash("sha256").update(apk).digest("hex") !== previewSha256) {
      // Do not serve an unsigned, replaced or accidentally omitted build.
      throw new ServiceUnavailableException("Android sinov APK hozir mavjud emas.");
    }
    return apk;
  }
}
