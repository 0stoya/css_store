"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { parseShopPath } from "@/lib/delegated-origin";
export function OrdinaryStoreChrome({ children }: { children: ReactNode }) {
  return parseShopPath(usePathname() || "") ? null : children;
}
