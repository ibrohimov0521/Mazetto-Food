package uz.mazettofood.staff;

import java.util.Arrays;

public final class StaffUploadTypesTest {
    private static void check(boolean value) {
        if (!value) throw new AssertionError("Unexpected upload type policy");
    }

    public static void main(String[] args) {
        String[] campaign = StaffUploadTypes.allowed(new String[] {
            "application/pdf,image/jpeg", "image/png", "image/webp", " APPLICATION/PDF ", "*/*"
        });
        check(Arrays.equals(campaign, new String[] {
            "application/pdf", "image/jpeg", "image/png", "image/webp"
        }));
        check("*/*".equals(StaffUploadTypes.pickerType(campaign)));
        check(StaffUploadTypes.matches(campaign, "application/pdf"));
        check(StaffUploadTypes.matches(campaign, "image/png"));
        check(!StaffUploadTypes.matches(campaign, "image/gif"));
        check(!StaffUploadTypes.matches(campaign, "application/zip"));
        check(!StaffUploadTypes.matches(campaign, null));
        String[] images = StaffUploadTypes.allowed(new String[] { "image/*", null });
        check("image/*".equals(StaffUploadTypes.pickerType(images)));
        check(StaffUploadTypes.matches(images, "image/jpeg"));
        check(!StaffUploadTypes.matches(images, "application/pdf"));
        check(StaffUploadTypes.allowed(new String[] { "application/*", "*/*", ".pdf" }).length == 0);
        System.out.println("Staff upload type policy passed");
    }
}
