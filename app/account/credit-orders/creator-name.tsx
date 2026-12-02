import { Suspense } from "react";

type CreatorNameProps = {
  labels: ReadonlyMap<number, string> | Promise<ReadonlyMap<number, string>>;
  orderId: number;
};

async function ResolvedCreatorName({ labels, orderId }: CreatorNameProps) {
  return (await labels).get(orderId) ?? "Name unavailable";
}

/** The page owns the single authorized lookup promise; only the name waits. */
export function CreditOrderCreatorName(props: CreatorNameProps) {
  if (!(props.labels instanceof Promise)) return props.labels.get(props.orderId) ?? "Name unavailable";
  return <Suspense fallback="Loading name…"><ResolvedCreatorName {...props}/></Suspense>;
}
