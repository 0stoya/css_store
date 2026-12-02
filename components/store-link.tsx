"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps } from "react";
import { parseShopPath, scopedStorePath } from "@/lib/delegated-origin";

export function useStorePath() {
  const pathname = usePathname();
  const scope = parseShopPath(pathname || "")?.scope ?? null;
  return (path: string) => scopedStorePath(scope, path);
}
export default function StoreLink({ href, prefetch, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const pathname = usePathname();
  const scope = parseShopPath(pathname || "")?.scope ?? null;
  return <Link {...props} href={scopedStorePath(scope, href)} prefetch={scope ? false : prefetch}/>;
}
