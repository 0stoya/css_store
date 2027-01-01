# Company PunchOut profiles

## Deployment order

1. Install the Commerce schema, compile DI and clear the GraphQL cache. Grant the separate PunchOut ACL plus company management only to authorised integration staff. Existing company scope still applies.
2. Deploy Store with the existing Fluid exchange signing key, issuer, audience, key ID, HTTPS origin, store code and persistent SQLite path. Configure PUNCHOUT_CONFIG_SOURCE=commerce on every instance sharing the session domain, including ordinary Store instances which must recognise reserved customers. Only the intended receiver needs PUNCHOUT_ENABLED=1. Use a single authoritative session database per receiver. Keep signing material on servers. Configure HTTPS and allow the signed cssPunchOutRegistry mutation through the Magento gateway. Keep request bodies and responses out of logs.
3. Deploy Admin. Before switching from environment profiles, recreate each partner in Admin during a controlled cutover. The managed source replaces the environment profile list. PUNCHOUT_ENABLED and the Commerce exchange flag remain platform controls. Missing configuration or unavailable Commerce blocks PunchOut. Close existing pilot sessions before changing source. Never deploy MOS mail redirects or simulator routes to Live.

## Onboarding

In Users & roles, prepare a dedicated non-admin buyer for one company and website using punchout-<unique-name>@example.invalid, or use an existing matching reserved principal. Restrict the catalogue and permissions. The operator must not repurpose personal accounts. Each concurrent session needs a separate principal. Account IDs remain reserved after disable or removal. Previous leased baskets are cleared on the next authorised start.

Open Companies → PunchOut configuration. Match the partner ID, From, To, Sender, deployment mode and exact HTTPS return hosts. Generate a random shared secret and exchange it privately before saving. Blank preserves the verifier. The raw secret cannot be read back. Select a technical account and set default UOM, form encoding and optional per-SKU classifications. Managed pricing uses ex-VAT unit prices. One profile per company, up to 100 principals per profile and 250 enabled profiles per store. An edit requires new sessions. Wait for old leases to expire if accounts are occupied.

Test with a cXML Request carrying deploymentMode="test". Omitting deploymentMode selects production. Verify callback origin, buyer cookie, response ID, total and one-use return. Check account and checkout isolation, zero native orders, secret rotation and disablement. Enable Live only after buyer acceptance. This covers requisitions, not incoming OrderRequest placement.

For rollback, disable the receiver and managed connections first. Preserve reservations and drain sessions. Before reverting the Store adapter, provision all reserved customer IDs in the legacy Store guard. Restore a legacy connection only after reviewing its explicit principal policy and clearing active credentials. Keep additive schema and reservation rows.
