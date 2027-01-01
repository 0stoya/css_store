"use server";

import { refresh } from "next/cache";
import { checkBasket, checkReplacement, limitsEnabled } from "@/lib/magento/employee-basket-limit";
import { redirect, unstable_rethrow } from "next/navigation";
import {
  assignCartEmployee,
  assignCartItemEmployee,
  getCustomerCartSummary,
  removeCartItem,
  updateCartItem,
} from "@/lib/magento/cart";
import { getEmployeeOrdering } from "@/lib/magento/employee";
import { requireCustomerToken, getStoreRedirect } from "@/lib/session";
import { assertEmployeeCatalogueAssignment } from "@/lib/employee-catalogue";

function message(error: unknown) {
  unstable_rethrow(error);
  return error instanceof Error ? error.message : "The basket could not be updated.";
}

function basketRedirect(go: (path: string) => never, kind: "error" | "notice", value: string): never {
  go(`/basket?${kind}=${encodeURIComponent(value)}`);
}

function itemUid(formData: FormData) {
  const uid = String(formData.get("item_uid") || "").trim();
  if (!uid) throw new Error("Basket item is missing.");
  return uid;
}

function employeeId(formData: FormData) {
  const id = Number(formData.get("employee_id"));
  if (!Number.isInteger(id) || id <= 0) throw new Error("Choose an active Employee.");
  return id;
}

async function changeQuantity(formData: FormData) {
  const token = await requireCustomerToken(formData);
  let failure: string | null = null;

  try {
    const uid = itemUid(formData);
    const quantity = Number(formData.get("quantity"));
    if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("Enter a quantity greater than zero.");

    const cart = await getCustomerCartSummary(token);
    if (!cart.itemsV2.items.some((item) => item.uid === uid)) throw new Error("That basket item is no longer available.");
    if (limitsEnabled()) {
      await checkReplacement(token, await getEmployeeOrdering(token), cart.id, uid, quantity);
    }
    await updateCartItem(token, cart.id, uid, quantity);
  } catch (error) {
    failure = message(error);
  }

  return failure;
}

export async function autosaveQuantity(formData: FormData) {
  const failure = await changeQuantity(formData);
  refresh();
  return failure;
}

export async function updateBasketItemAction(formData: FormData) {
  const go: (path: string) => never = await getStoreRedirect(redirect);
  const failure = await changeQuantity(formData);
  basketRedirect(go, failure ? "error" : "notice", failure || "Basket quantity updated.");
}

export async function removeBasketItemAction(formData: FormData) {
  const go: (path: string) => never = await getStoreRedirect(redirect);
  const token = await requireCustomerToken(formData);
  let failure: string | null = null;

  try {
    const uid = itemUid(formData);
    const cart = await getCustomerCartSummary(token);
    if (!cart.itemsV2.items.some((item) => item.uid === uid)) throw new Error("That basket item is no longer available.");
    const current = await removeCartItem(token, cart.id, uid);
    if (current.id !== cart.id || current.itemsV2.items.some((item) => item.uid === uid)) {
      throw new Error("Magento did not confirm removal. Review the basket before retrying.");
    }
  } catch (error) {
    failure = message(error);
  }

  basketRedirect(go, failure ? "error" : "notice", failure || "Item removed from basket.");
}

export async function assignBasketEmployeeAction(formData: FormData) {
  const go: (path: string) => never = await getStoreRedirect(redirect);
  const token = await requireCustomerToken(formData);
  let failure: string | null = null;

  try {
    const id = employeeId(formData);
    const [cart, ordering] = await Promise.all([getCustomerCartSummary(token), getEmployeeOrdering(token)]);
    if (!ordering.usesEmployee) throw new Error("Employee ordering is not enabled for this company.");
    if (ordering.multiEmployeeBasket) throw new Error("This company assigns Employees per basket line.");
    if (!ordering.employees.some((employee) => employee.employee_id === id)) throw new Error("Choose an active Employee from this company.");
    if (!cart.itemsV2.items.length) throw new Error("The basket is empty.");
    await assertEmployeeCatalogueAssignment(token, id, cart.id);
    await checkBasket(token, ordering, cart.id, id);
    await assignCartEmployee(token, cart.id, id);
  } catch (error) {
    failure = message(error);
  }

  basketRedirect(go, failure ? "error" : "notice", failure || "Basket Employee updated.");
}

export async function assignBasketItemEmployeeAction(formData: FormData) {
  const go: (path: string) => never = await getStoreRedirect(redirect);
  const token = await requireCustomerToken(formData);
  let failure: string | null = null;

  try {
    const uid = itemUid(formData);
    const id = employeeId(formData);
    const [cart, ordering] = await Promise.all([getCustomerCartSummary(token), getEmployeeOrdering(token)]);
    if (!ordering.usesEmployee) throw new Error("Employee ordering is not enabled for this company.");
    if (!ordering.multiEmployeeBasket) throw new Error("This company uses one Employee for the whole basket.");
    if (!ordering.employees.some((employee) => employee.employee_id === id)) throw new Error("Choose an active Employee from this company.");
    if (!cart.itemsV2.items.some((item) => item.uid === uid)) throw new Error("That basket item is no longer available.");
    await assertEmployeeCatalogueAssignment(token, id, cart.id, uid);
    await assignCartItemEmployee(token, cart.id, uid, id);
  } catch (error) {
    failure = message(error);
  }

  basketRedirect(go, failure ? "error" : "notice", failure || "Basket line Employee updated.");
}
