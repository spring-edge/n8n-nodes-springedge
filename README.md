# n8n-nodes-springedge

**SMS and WhatsApp messaging for n8n**: community nodes for [SpringEdge](https://www.springedge.com) SMS (India, DLT) and the WhatsApp Business API.

- **Spring Edge** node: send SMS, check delivery status, balance, sender headers and DLT templates.
- **Spring Edge Delivery Trigger** node: receives Spring Edge delivery reports (callback URL).
- **Spring Edge WhatsApp** node: send WhatsApp templates, texts and files, check message status, list numbers and approved templates.
- **Spring Edge WhatsApp Trigger** node: starts a workflow on WhatsApp delivery updates and customers' messages (signed webhook).

**Setup guide:** [Spring Edge SMS for n8n](https://docs.google.com/document/d/1-3HJjWS72wS5kAU6zHuw6_sGkE6IkrxyvoI6n97vfg0/view) (step by step, with DLT rules and troubleshooting).

## Install

Self-hosted n8n: **Settings > Community Nodes > Install**, enter `n8n-nodes-springedge`, accept the risk prompt and install.

n8n Cloud (and self-hosted n8n with verified nodes enabled): this is a verified node. Open the nodes panel,
search for **Spring Edge** and install it. n8n reviews each new version before it appears there, so the newest
npm version can reach Cloud a little later. The HTTP Request workflows in `workflows/` use built-in nodes only.

## Credentials

Create a **Spring Edge API** credential and paste the API key from the Spring Edge panel.
The credential test calls `status/credit`. Spring Edge answers "Invalid Credentials or Inactive
Account" both for a wrong key and for a zero balance.

## Operations

| Resource | Operation | Endpoint |
| --- | --- | --- |
| SMS | Send (sender from your approved headers, to, message; options Unicode, Promotional, Label, Callback URL) | `web/send` |
| SMS | Get Status (by message ID or mobile number) | `status/message` |
| SMS | Get Group Status (by group ID from Send) | `status/group` |
| Account | Get Balance | `status/credit` |
| Sender | List Headers | `web/get_headers` |
| Template | List (approved templates of a sender, with the number of `{#var#}` slots) | `web/get_templates` |
| Template | Fill (replaces each `{#var#}` in order with your values; no API call) | none |

### DLT notes

- The message must match an approved DLT template of the chosen sender exactly; only the `{#var#}`
  slots may change. Use Template > List to copy the approved text and Template > Fill to build it.
- There is no template ID parameter; Spring Edge matches the text.
- Promotional SMS can only be sent between 9 AM and 9 PM IST.

### Errors

Spring Edge returns most errors as HTTP 200 with an error text. The node turns them into n8n errors
with a hint, e.g. `Invalid Template Match` -> "The message text must match an approved DLT template
...". HTTP 429 shows the Retry-After value. Turn on **Continue On Fail** to get errors as items.

## Delivery reports

Add a **Spring Edge Delivery Trigger**, activate the workflow and copy its Production URL. Pass it as
the **Callback URL** option of SMS > Send. Spring Edge calls it (GET) and the trigger outputs
`status`, `label`, `recipient` and `messageid`. Spring Edge has no webhook registration API, so the
URL is set per message.

## WhatsApp

Uses the same **Spring Edge API** credential (one key works for SMS and WhatsApp when WhatsApp is
enabled on the account; otherwise Spring Edge answers error 190). Every WhatsApp operation also asks for
the **Phone Number ID** and **WABA ID** from the Spring Edge panel (WhatsApp > Connections).

| Resource | Operation | Notes |
| --- | --- | --- |
| Message | Send Template | Any time, also to people who never wrote to you. Pick an approved template; fill Body Values in order (`{{1}}`, `{{2}}`...) or by name, Header (text, or an https link / uploaded file ID for an image, video or PDF header) and Button Values (one per button that takes a value, in the order the buttons appear, e.g. a link button ending in a variable and a copy-code button). Authentication (OTP) templates fill their button by themselves. Missing or extra values are refused before anything is sent |
| Message | Send Text | Only within 24 hours of the customer's last message |
| Message | Send Media | Photo, document, video or audio from a public https link; same 24-hour rule |
| Message | Get Status | Sent, delivered, read or failed, by message ID (`wamid...`) |
| Account | List Numbers | Your WhatsApp numbers and quality rating |
| Account | List Templates | Approved templates |

Each send carries an idempotency key (default: execution + node + item), so re-running the same item
does not send or charge twice. **Reference** (option) comes back in delivery updates and Get Status.
With **Continue On Fail**, errors come back as items with `code`, `kind` and `canFallBackToSms`
(e.g. 131047, outside the 24-hour window): route those to the SMS node for an SMS fallback.

**WhatsApp Trigger:** activate the workflow, copy the node's Production URL (https) into the Spring
Edge panel under WhatsApp API > Webhook settings, and paste the signing secret shown there into the
node. Events without a valid `X-Hub-Signature-256` are refused (HTTP 401). Choose Customer Message
and/or Delivery Update. Spring Edge sends no delivery updates for campaigns, inbox replies or
automatic replies, and may repeat or reorder events: de-duplicate on message ID + status.

## Development

```bash
npm install
npm run build   # n8n-node build
npm run lint    # n8n-node lint
npm test        # node --test, mocked HTTP
```

## License

MIT

## Releasing

1. Bump `version` in `package.json` and commit.
2. Tag and push: `git tag v0.1.0 && git push --tags`.
3. The **Publish to npm** GitHub Action lints, builds, tests and runs `npm run release` (the n8n CLI publishes with provenance). It needs either an `NPM_TOKEN` repository secret (npm granular access token with publish rights) or npm trusted publishing configured for this repo and the `publish.yml` workflow.
4. After the first release, submit the package for verification in the n8n Creator Portal so it appears on n8n Cloud.
