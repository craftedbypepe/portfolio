# Attempt 0: rejected by the provider (no credit)

On 2026-12-06 the owner started the Mosaic pilot twice (16 and 3 calls). Every call was refused by the Anthropic API
with HTTP 400 "Your credit balance is too low to access the Anthropic API" (for example request
req_011Chm9nvhyeEdt6XMMpVQA4). No model ran: each row has steps 0 and usage null.

The runner counted each failed call at its full reservation (USD 1.824 in total) because it cannot tell a refused
request from one that was billed. The owner checked the Anthropic Console spend page afterwards and it showed
USD 0.00 spent for the organization and the Default workspace, so the actual spend was zero.

These files are kept as a record and are not results. The pilot ledger was restarted from zero for the real run.
