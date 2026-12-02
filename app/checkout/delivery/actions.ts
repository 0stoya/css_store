"use server";

import { redirect, unstable_rethrow } from "next/navigation";
import {
  getDeliveryContext,
  setNewShippingAddress,
  setSavedShippingAddress,
  setShippingMethod,
} from "@/lib/magento/shipping";
import { requireCustomerToken, getStoreRedirect } from "@/lib/session";
import { assertNormalCheckoutSession } from "@/lib/punchout/guard";
import { getEmployeeOrdering } from "@/lib/magento/employee";
import {
  assignedOwnedAddress,
  assertControlledCartReady,
  cartOnlyRecipientAddress,
  controlledDeliveryApplies,
  selectedCartEmployeeId,
} from "@/lib/controlled-employee-delivery";
import { clearEmployeeDeliveryReview } from "@/lib/employee-delivery-review";
import { readCompanyDeliveryPolicy, assertCompanySavedAddress, assertCompanyNewAddress, assertCompanyCartDestination } from "@/lib/company-delivery-policy";

function text(formData: FormData, key: string, required = true) {
  const value = String(formData.get(key) || "").trim();
  if (required && !value) throw new Error(`${key.replaceAll("_", " ")} is required.`);
  return value;
}

function deliveryRedirect(go: (path: string) => never, kind: "error" | "notice", value: string): never {
  go(`/checkout/delivery?${kind}=${encodeURIComponent(value)}`);
}

function message(error: unknown) {
  unstable_rethrow(error);
  return error instanceof Error ? error.message : "Delivery details could not be updated.";
}

function assertCheckoutContext(context: Awaited<ReturnType<typeof getDeliveryContext>>) {
  const cart = context.customerCart;
  const capabilities = context.css_ordering_capabilities;
  if (!cart?.id || cart.total_quantity <= 0) throw new Error("Your basket is empty.");
  if (!capabilities.authenticated || !capabilities.company_context || !capabilities.company_active || !capabilities.can_checkout) {
    throw new Error("This company is not currently allowed to proceed through checkout.");
  }
  return cart;
}

export async function selectSavedShippingAddressAction(formData: FormData) {
  const go: (path: string) => never = await getStoreRedirect(redirect);
  await assertNormalCheckoutSession();
  const token = await requireCustomerToken(formData);
  let failure: string | null = null;

  try {
    const addressId = Number(formData.get("customer_address_id"));
    if (!Number.isInteger(addressId) || addressId <= 0) throw new Error("Choose a saved delivery address.");

    const context = await getDeliveryContext(token);
    const cart = assertCheckoutContext(context);
    if (await controlledDeliveryApplies(context)) {
      throw new Error("This company requires the Employee's assigned address and a delivery recipient.");
    }
    if (!context.customer.addresses.some((address) => address.id === addressId)) {
      throw new Error("That saved delivery address is not available to this customer.");
    }

    assertCompanySavedAddress(context, await readCompanyDeliveryPolicy(context), addressId);
    await setSavedShippingAddress(token, cart.id, addressId);
    await clearEmployeeDeliveryReview();
  } catch (error) {
    failure = message(error);
  }

  deliveryRedirect(go, failure ? "error" : "notice", failure || "Delivery address selected.");
}

export async function setNewShippingAddressAction(formData: FormData) {
  const go: (path: string) => never = await getStoreRedirect(redirect);
  await assertNormalCheckoutSession();
  const token = await requireCustomerToken(formData);
  let failure: string | null = null;

  try {
    const context = await getDeliveryContext(token);
    const cart = assertCheckoutContext(context);
    if (await controlledDeliveryApplies(context)) {
      throw new Error("Custom delivery addresses are disabled for this company's Employee ordering.");
    }
    const street = [text(formData, "street_1"), text(formData, "street_2", false)].filter(Boolean);
    const region = text(formData, "region", false);
    const company = text(formData, "company", false);
    const saveInAddressBook = String(formData.get("save_in_address_book") || "") === "1";
    if (token.startsWith("cssimp1_") && saveInAddressBook) throw new Error("Delegated shopping cannot modify the buyer’s address book.");
    assertCompanyNewAddress(await readCompanyDeliveryPolicy(context), saveInAddressBook);

    await setNewShippingAddress(token, cart.id, {
      firstname: text(formData, "firstname"),
      lastname: text(formData, "lastname"),
      ...(company ? { company } : {}),
      street,
      city: text(formData, "city"),
      ...(region ? { region } : {}),
      postcode: text(formData, "postcode"),
      country_code: text(formData, "country_code").toUpperCase(),
      telephone: text(formData, "telephone"),
      save_in_address_book: saveInAddressBook,
    });
    await clearEmployeeDeliveryReview();
  } catch (error) {
    failure = message(error);
  }

  const saveRequested = String(formData.get("save_in_address_book") || "") === "1";
  deliveryRedirect(go, 
    failure ? "error" : "notice",
    failure || (saveRequested
      ? "Delivery address selected. Magento will save it to your address book when the order is placed."
      : "Delivery address applied to this basket."),
  );
}

// One order-specific shipping address, created exclusively from the manager's
// existing Magento address and a buyer-entered recipient. Browser inputs are
// never trusted for the physical destination.
export async function confirmControlledEmployeeDeliveryAction(formData: FormData) {
  const go: (path: string) => never = await getStoreRedirect(redirect);
  await assertNormalCheckoutSession();
  const token = await requireCustomerToken(formData);
  let failure: string | null = null;

  try {
    const [delivery, ordering] = await Promise.all([
      getDeliveryContext(token),
      getEmployeeOrdering(token),
    ]);
    const cart = assertCheckoutContext(delivery);
    if (!await controlledDeliveryApplies(delivery)) {
      throw new Error("Controlled Employee delivery is not enabled for this company.");
    }
    const employeeId = selectedCartEmployeeId(delivery);
    if (!employeeId || !ordering.employees.some((employee) => employee.employee_id === employeeId)) {
      throw new Error("Choose an active Employee for this order.");
    }
    const address = await assignedOwnedAddress(delivery, employeeId);
    if (!address) {
      throw new Error("No delivery address is assigned to this Employee. Contact your company administrator.");
    }
    assertCompanySavedAddress(delivery, await readCompanyDeliveryPolicy(delivery), address.id);
    const recipient = text(formData, "recipient_name");
    await setNewShippingAddress(token, cart.id, cartOnlyRecipientAddress(address, recipient));
    // Verify Magento retained the recipient and exact assigned physical
    // destination before clearing the existing checkout review guard.
    const confirmed = await assertControlledCartReady(token, cart.id);
    if (!confirmed.controlled || confirmed.addressId !== address.id) {
      throw new Error("Magento did not retain the assigned delivery destination.");
    }
    const updated = await getDeliveryContext(token);
    if (updated.customerCart.id !== cart.id ||
      updated.css_company_context.selected_company_id !== delivery.css_company_context.selected_company_id ||
      updated.css_company_context.customer_id !== delivery.css_company_context.customer_id) {
      throw new Error("Your basket or company changed. Review delivery.");
    }
    await assertCompanyCartDestination(updated, await readCompanyDeliveryPolicy(updated));
    await clearEmployeeDeliveryReview();
  } catch (error) {
    failure = message(error);
  }

  deliveryRedirect(go, failure ? "error" : "notice",
    failure || "Delivery recipient and assigned address confirmed for this order.");
}

export async function selectShippingMethodAction(formData: FormData) {
  const go: (path: string) => never = await getStoreRedirect(redirect);
  await assertNormalCheckoutSession();
  const token = await requireCustomerToken(formData);
  let failure: string | null = null;

  try {
    const carrierCode = text(formData, "carrier_code");
    const methodCode = text(formData, "method_code");
    const context = await getDeliveryContext(token);
    const cart = assertCheckoutContext(context);
    const shippingAddress = cart.shipping_addresses[0];
    if (!shippingAddress) throw new Error("Choose a delivery address before selecting a delivery method.");

    const method = shippingAddress.available_shipping_methods.find(
      (candidate) => candidate.carrier_code === carrierCode && candidate.method_code === methodCode,
    );
    if (!method || method.available === false) {
      throw new Error("That delivery method is no longer available for this basket.");
    }

    await assertCompanyCartDestination(context, await readCompanyDeliveryPolicy(context));
    await setShippingMethod(token, cart.id, carrierCode, methodCode);
  } catch (error) {
    failure = message(error);
  }

  deliveryRedirect(go, failure ? "error" : "notice", failure || "Delivery method selected.");
}
