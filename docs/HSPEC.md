# Write a Human Specification

Use HSpec to review a business process, its visible outcomes, and the decisions a human needs to make about it. Describe the behavior in everyday language. Include errors, exceptions, business constraints, and significant architecture trade-offs when they affect that understanding. Link the ADR for the reasoning behind a decision.

Keep HSpec and Spec in separate Markdown files. Spec records precise requirements, contracts, edge cases and verification. Each HSpec area can refer to several technical requirements. Put those references in ordinary Markdown links on a `Spec:` line. Keep distinct business areas in separate files when they are usually read separately.

Example `docs/hspec/basket.md`

```markdown
# Basket

<a id="basket-total-policy"></a>

## Basket total

Changing the quantity updates the basket total. Each additional unit adds the displayed item price once.

Spec: [Calculation](../specs/basket.md#basket-calculation) · [Quantity rules](../specs/basket.md#basket-quantity)
```

Put an optional stable anchor such as `<a id="basket-total-policy"></a>` on its own line immediately before its heading. Blank lines are allowed between them. Use the same convention in technical specs to keep links and archived updates stable as heading titles change. HASW also accepts Markdown heading anchors.

Register a file or specific section as `hspec` in a project route. `hasw init` discovers files in `hspec` or `hspecs` directories at the root or under a documentation directory. Reuse the same HSpec area from different routes when appropriate. `hasw hspec <route>` opens that area and lists linked technical sections in JSON. The ordinary handoff provides a route and opens technical context first.

For a behavior change, use the route to identify the affected Spec and HSpec. Confirm significant outcomes or trade-offs with the human, then stage affected sections through `hasw update <id> --section rules --target <file.md#anchor>` and review the combined archive preview. A new section can be staged using `--operation add`. Existing projects can start with one covered area and expand it as the team changes behavior.

For a technical-only change, update the affected technical requirements as needed. Open HSpec when the consequences reach human expectations or decisions. For removals, update the linked description and technical references in the same change.

`hasw check` and archive preview validate configured HSpec links, scoped `Spec:` references, and ambiguous section IDs. The agent checks whether implementation, tests, HSpec and Spec agree. Surface differences before accepting the change.
