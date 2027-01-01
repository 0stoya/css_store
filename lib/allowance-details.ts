export type AllowanceTarget = { sku: string } | { uid: string } | { group: number };
export type Breakdown = {
  employee_name: string | null;
  main_limit: number;
  main_days: number;
  main_purchased: number;
  main_last_day: string;
  rolling_limit: number | null;
  rolling_days: number | null;
  rolling_purchased: number | null;
  basket_quantity: number;
  additional: number;
};

export function validBreakdown(data: Breakdown | null, employee: boolean): data is Breakdown {
  if (!data || (employee ? typeof data.employee_name !== "string" || !data.employee_name.trim()
    : data.employee_name !== null)) return false;
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
  const count = (n: unknown): n is number => valid(n) && Number.isSafeInteger(n);
  if (!count(data.main_limit) || !count(data.main_purchased) || !count(data.main_days) || !data.main_days
    || !valid(data.basket_quantity) || !valid(data.additional)
    || !/^\d{4}-\d{2}-\d{2}$/.test(data.main_last_day)
    || !Number.isFinite(Date.parse(data.main_last_day))
    || new Date(data.main_last_day).toISOString().slice(0,10) !== data.main_last_day) return false;
  return (data.rolling_limit === null && data.rolling_days === null && data.rolling_purchased === null)
    || (count(data.rolling_limit) && count(data.rolling_days) && data.rolling_days > 0 && count(data.rolling_purchased));
}
