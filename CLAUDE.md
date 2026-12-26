# BeaulaKrafts website

Small handmade soy candle and gifting brand from Hyderabad, India. Live at beaulakrafts.com. Prices in ₹. Most visitors are on mobile.

## Design rules

- Keep the existing look: deep plum, cream backgrounds, muted gold accents, serif headings, clean sans-serif body.
- No carousels, sliders, auto-rotating banners, pop-ups or scroll animations. Everything static. Only small hover states on buttons and links. Exceptions: the product photo carousel on product pages, and the top announcement bar (see Working rules).
- Mobile-first. Check layouts at 375px, 768px and 1280px.
- Accessible: alt text on all images, labelled buttons, text contrast at least 4.5:1.
- Images: lazy-load below the fold, keep files under 300 KB.
- Hide any section or category that has no content, never show empty tiles.

## Working rules

- Before editing, explore the codebase and tell me which files you'll change.
- Do one feature at a time. Don't touch checkout, cart or payment logic unless asked.
- Reuse existing components and styles. Don't add new libraries without asking.
- Any new text or image (offer bar, hero image, reviews, Instagram photos) must be editable from the admin, not hardcoded.
- After each change, run the build/tests and fix errors before saying it's done.
- Stop and check with me after each major step.
- Never commit secrets or .env files.
- The site has a custom-built admin panel (no third-party CMS). Any new editable content must be added to this admin panel.
- Exception: the top announcement bar may rotate messages by sliding them from left to right (pauses on hover and focus, stays still for reduced-motion). No other auto-rotating elements.

## Coding guidelines

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

### 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

### 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.
