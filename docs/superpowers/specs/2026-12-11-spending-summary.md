# Private spending-summary sync

Add Settings → Share spending summary, disabled by default on each device. When enabled and online in the foreground, publish the current Monday-start week and three prior weeks in PHP. Share only week labels, six fixed category totals, Other, and a server-assigned update timestamp; no income, balances, notes, names, transactions or account credentials. Exclude transfers, card payments, and other people's portions/paybacks; preserve the user's share. Do not overwrite user source data.

One trusted HTTPS relay writes to the single private Google Sheet provisioned by its operator. A separate limited-purpose write token authorizes uploads; a dedicated service account granted access only to this sheet writes the rows. Never use a Fin.AI cloud key or an LLM provider. Keep permissions and live configuration separate from the code review. Turning the switch off stops new uploads; the owner controls existing Sheet data and may revoke the relay's access.
