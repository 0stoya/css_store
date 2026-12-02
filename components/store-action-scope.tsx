import { FORM_SCOPE } from "@/lib/delegated-origin";

export function StoreActionScope({ scope }: { scope: string | null }) {
  return scope ? <input type="hidden" name={FORM_SCOPE} value={scope}/> : null;
}
