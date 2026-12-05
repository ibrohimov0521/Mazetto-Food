import Image from "next/image";

export function AddonIcon({ src }: { src?: string | null | undefined }) {
  if (!src || !/^\/addons\/[a-z0-9-]+\.webp$/.test(src)) return null;

  return (
    <Image
      alt=""
      className="h-8 w-8 shrink-0 object-contain"
      height={32}
      src={src}
      unoptimized
      width={32}
    />
  );
}
