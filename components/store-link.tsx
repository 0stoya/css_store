"use client";
import Link from "next/link";
import { createContext, useCallback, useContext, type ComponentProps, type ReactNode } from "react";
import { scopedStorePath } from "@/lib/delegated-origin";

const StoreScope = createContext<string | null>(null);

export function StoreScopeProvider({ scope, children }: { scope: string; children: ReactNode }) {
  return <StoreScope.Provider value={scope}>{children}</StoreScope.Provider>;
}
export function useStorePath() {
  const scope = useContext(StoreScope);
  return useCallback((path: string) => scopedStorePath(scope, path), [scope]);
}
export default function StoreLink({ href, prefetch, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const scope = useContext(StoreScope);
  return <Link {...props} href={scopedStorePath(scope, href)} prefetch={scope ? false : prefetch}/>;
}
