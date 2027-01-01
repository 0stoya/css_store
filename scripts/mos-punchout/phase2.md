# MOS-only buyer · Phase 2A

Keep this branch outside the Store release. Use the private MOS instance of css_store#155, Fluid#218 with mail sandbox #209 and css_admin#228. Set the managed test profile delivery site to MOS-DELIVERY before starting a new shopping session. Keep #98 reserved.

For the private Next process on loopback port 3187 set PUNCHOUT_INBOUND_ENABLED=1 with PUNCHOUT_CONFIG_SOURCE=commerce. Leave public PM2 unchanged. Deny both /api/punchout/cxml and /api/punchout/orders in public nginx. Forward /_mos-buyer/decision to the same protected buyer server as /_mos-buyer/return. Keep the original browser binding cookie through the decision and clear the Store cookies on return.

The standalone MOS entry uses MOS_INBOUND=1. For the existing managed launcher that imports simulator directly, add this property to its options alongside the one-use setup transport.

```js
sendOrder: opts => fetch("http://127.0.0.1:3187/api/punchout/orders", opts),
```

Pin the launcher to the new Store and simulator commits after reviewing the diffs. Keep operator access, one-use setup, local SQLite, expiry timer and cleanup. No credentials in CLI arguments, captures or logs.

1. Start a new private session, return two A800/07 at £2.89 EA. Check £5.78. The return alone creates no PO.
2. Approve, send and confirm TEST with a single receipt for the same number in Admin. Resend and expect DUPLICATE with the same receipt count.
3. In a fresh session reject and confirm no receipt. Check sales and credit counts remain unchanged, no ERP call and no checkout. Shut down the private instance and disable the test profile.
