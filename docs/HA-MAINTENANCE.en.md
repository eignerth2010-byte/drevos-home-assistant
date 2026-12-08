# Setup verification and maintenance in Home Assistant

[Deutsch](HA-MAINTENANCE.de.md) · [Update the Pi once](MAINTENANCE.en.md)

**Drevos integration 0.4.0** adds reading verification and voluntary maintenance directly in HA. No additional phone app is needed for the owner. The Pi requires **gateway 0.2.0 or newer**. Normal HA access and reading verification remain local.

## Open the page

1. Update Drevos Smoker in Marketplace (HACS on older installations), or replace the entire `custom_components/drevos` folder for a manual installation.
2. Restart Home Assistant and reload the browser or Companion app. Keep the existing integration and pairing.
3. Sign in as a **Home Assistant administrator**, open **Drevos** in the sidebar and choose **Setup & maintenance**.
4. Select the intended oven when several are configured. Every request is bound to this gateway.

If the page asks for a Pi update, follow the [Pi guide](MAINTENANCE.en.md) first. Updating HA does not update the Pi. A Pi already running gateway 0.2.0 needs no further Pi update for this HA interface.

## Verify readings

Choose **Read values now**. For each of the 15 supported values, select **Correct**, **Different** or **Not checkable**; enter the actual display value for differences. All values must be marked before saving the report privately on the Pi. A snapshot expires after five minutes; read fresh values before saving after expiry.

This report does not verify unknown PLC write addresses or enable oven control permissions.

## Find an actual-temperature register

Choose chamber or core, enter the actual display temperature (such as `17.5` or `−2.2`), change the probe temperature and compare new display values. Leave heating, smoke, timer and automatic mode off.

Only **D300–D319** are read. Adoption needs at least three distinct temperatures spanning **0.5 °C**, and a unique matching register history. The Pi stores the confirmed read mapping, which HA then uses. If D301 and D311 both match every comparison, the mapping stays unchanged. Independently check both probes if their addresses conflict. **Start new search** clears the current UI selection.

Search never writes PLC registers, changes write addresses, starts equipment or enables oven control permission.

## Grant maintenance access

1. Read the full-access notice and explicitly select its checkbox.
2. Choose **Grant full access for 15 minutes**. The countdown begins immediately.
3. Share the private code only with a trusted supporter. They connect through **Info → Connect as supporter** in the Drevos app/Web App, or the PC maintenance tool.
4. This page shows the current status and remaining time. **End maintenance now** revokes access.

The grant allows full read/write system access to Pi files, programs, configuration and services without a new owner confirmation for every repair. Expiry/revocation cancels running maintenance commands; completed changes remain.

**HA and the app share one Pi session.** Returning to oven controls, closing this page or restarting HA does not revoke it. Reopen this page to recover the authoritative status/countdown or end it through the app. This grant expires after at most 15 minutes; restarting the Pi also ends it. This is a support-access deadline, not an oven timer.

Codes and reports are not published as HA entities, state attributes or Recorder entries. The HA server also checks administrator access. The UI holds the code temporarily and clears its display on leaving. The actual support connection uses the existing encrypted relay and its operator free-tier limits. No additional end-user account, VPN or router port forwarding is required.

## Troubleshooting

| Situation | Next step |
| --- | --- |
| Page missing | Install integration 0.4.0, restart HA, reload the page and check administrator access. |
| Pi update required | Update the Pi, then refresh status. |
| Gateway not loaded | Check the Pi and the HA integration connection. |
| Gateway busy | Wait briefly and explicitly repeat the read. Actions are never retried automatically. |
| Request not confirmed | Refresh status/readings first. A grant may already have succeeded; do not blindly repeat it. |
| Comparison expired | Read fresh values and compare again. |
| Ambiguous register history | Compare additional actual display values; do not guess an address. |

The HA integration/interface remain MIT licensed. Separate Pi/app licensing is unchanged.
