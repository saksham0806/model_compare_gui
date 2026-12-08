# Project decisions

## Catalogue sort options

The catalogue opens with newest releases first. The sort control also offers name (A–Z) and the original default order, which ranks by number of benchmark scores, then newest release date, then name. When release date is used for ordering, missing or invalid dates appear last within that group and dates that tie use alphabetical order.

A fixed release date sort would make the previous benchmark order unavailable. Opening with benchmark coverage would put some older models above newer releases on first load. A catalogue-local control offers both orders and keeps the prior newest-first opening behavior. Sorting the shared model list would also affect other views.

## Removal from comparison headings

Resolved and unavailable model headings use the same pool removal action as the Pool Tray. The action saves pool membership and clears the baseline when that model is removed. A matrix-only removal would leave the saved pool out of sync with the table.
