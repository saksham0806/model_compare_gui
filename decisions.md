# Project decisions

## Catalogue sort options

The catalogue opens with newest releases first. The sort control also offers name (A–Z) and the original default order, which ranks by number of benchmark scores, then newest release date, then name. When release date is used for ordering, missing or invalid dates appear last within that group and dates that tie use alphabetical order.

A fixed release date sort would make the previous benchmark order unavailable. Opening with benchmark coverage would put some older models above newer releases on first load. A catalogue-local control offers both orders and keeps the prior newest-first opening behavior. Sorting the shared model list would also affect other views.

## Removal from comparison headings

Resolved and unavailable model headings use the same pool removal action as the Pool Tray. The action saves pool membership and clears the baseline when that model is removed. A matrix-only removal would leave the saved pool out of sync with the table.

## Public Vercel workbench

The hosted workbench is public and requires no sign-in or API keys. It saves each visitor's pools, custom models, score overrides, and settings in that browser. A Vercel function fetches a fixed set of keyless public data sources. The local server continues to use its file-backed workspace and supports the optional Artificial Analysis key.

Publishing the local server directly would expose one shared, writable workspace and rely on ephemeral function storage. A hosted database with anonymous accounts would add service configuration and ongoing storage for data that can stay in the visitor's browser. The chosen design keeps data separate without hosting user records. Browser storage is specific to the site and browser profile.
